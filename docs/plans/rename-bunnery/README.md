# Renaming the product to bunnery

**Status:**
- The plan was written on 2026-12-05 against `develop` at `6c459608`
  (3.4.0), and revised twice the same day after the user's answers. Every
  question is decided ([§6](#6-decisions)).
- The npm organisation `bunnery` and the GitHub organisation `bunnery` exist,
  and the user is an admin of the GitHub one.
- **Nothing is built yet.** The rename waits for the quiet window after 3.5.0
  ([§5](#5-order-timing-and-branches-in-flight)).

## In plain words

**Today**, the ten packages are published as `@kingsleyweb/bun-*`, from
`kingsloob1/bun-node`, out of folders named `packages/bun-*`.

**From 4.0.0:**
- they are `@bunnery/common`, `@bunnery/jobs`, `@bunnery/nest` and so on;
- they are published from `bunnery/bunnery`;
- they live in `packages/common`, `packages/jobs` and so on, with their
  examples in `examples/common`, `examples/jobs` and so on;
- the docs site is called bunnery and lives at `bunnery.kingsleyweb.net`.

"kingsleyweb" stays as the company name only.

**The naming rule:**
- **A package named in words is `@bunnery/jobs`**, everywhere: READMEs, the
  site, error messages, code comments, `CLAUDE.md`.
- **Plain `jobs` is only a path or a commit scope:** `packages/jobs`,
  `feat(jobs)`.
- **`bun-jobs` stays only where code or stored data depend on it:** Redis keys,
  table names, headers, tokens and option values. It also stays in records:
  plans, evidence, and the changelog before 4.0.0.

**How the rename is done.** One script makes every change, in this order:
1. Move the folders, as a pure `git mv`.
2. Fix every path.
3. Rename every import through a ten-entry name map.
4. Rewrite the names in prose.
5. Rewrite the names in error messages.

Running the script again changes nothing, and it checks its own result. A test
runs that check from then on.

**When.** Three PRs, in one quiet window, all before 4.0.0 is published. The
window opens once these have merged and 3.5.0 is out under the old name:
- the auto logout work;
- the docs-site PRs that are open;
- the small fixes.

A full rehearsal on a branch beforehand keeps the window to about two and a
half days.

## Contents

1. [The name map, and what changes](#1-the-name-map-and-what-changes)
2. [The measured scope](#2-the-measured-scope)
3. [How the rename is made](#3-how-the-rename-is-made)
4. [The PRs](#4-the-prs)
5. [Order, timing and branches in flight](#5-order-timing-and-branches-in-flight)
6. [Decisions](#6-decisions)
7. [What only the user can do](#7-what-only-the-user-can-do)
8. [How it is proved](#8-how-it-is-proved)
9. [Risks](#9-risks)
10. [Follow-ups outside the repository](#10-follow-ups-outside-the-repository)

## 1. The name map, and what changes

### The map

| Folder until 3.5.0 | Folder from 4.0.0 | npm until 3.5.0 | npm from 4.0.0 |
|---|---|---|---|
| `packages/bun-common` | `packages/common` | `@kingsleyweb/bun-common` | `@bunnery/common` |
| `packages/bun-contract` | `packages/contract` | `@kingsleyweb/bun-contract` | `@bunnery/contract` |
| `packages/bun-nest` | `packages/nest` | `@kingsleyweb/bun-nest` | `@bunnery/nest` |
| `packages/bun-jobs` | `packages/jobs` | `@kingsleyweb/bun-jobs` | `@bunnery/jobs` |
| `packages/bun-ui` | `packages/ui` | `@kingsleyweb/bun-ui` | `@bunnery/ui` |
| `packages/bun-cache` | `packages/cache` | `@kingsleyweb/bun-cache` | `@bunnery/cache` |
| `packages/bun-client` | `packages/client` | `@kingsleyweb/bun-client` | `@bunnery/client` |
| `packages/bun-security` | `packages/security` | `@kingsleyweb/bun-security` | `@bunnery/security` |
| `packages/bun-sql` | `packages/sql` | `@kingsleyweb/bun-sql` | `@bunnery/sql` |
| `packages/bun-auth` | `packages/auth` | `@kingsleyweb/bun-auth` | `@bunnery/auth` |
| retired in 3.0.0-rc.1 | — | `@kingsleyweb/bun-jobs-ui` | deprecated again: `@bunnery/ui`, import `@bunnery/ui/jobs` |
| retired in 3.0.0-rc.1 | — | `@kingsleyweb/bun-api-docs-ui` | deprecated again: `@bunnery/ui`, import `@bunnery/ui/docs` |

**Examples follow the packages.** Seven folders move:

| From | To |
|---|---|
| `examples/bun-auth` | `examples/auth` |
| `examples/bun-cache` | `examples/cache` |
| `examples/bun-common` | `examples/common` |
| `examples/bun-jobs` | `examples/jobs` |
| `examples/bun-nest` | `examples/nest` |
| `examples/bun-security` | `examples/security` |
| `examples/bun-ui` | `examples/ui` |

`examples/docs` keeps its name. After the move, each package's folder name, its
site section's slug and its npm name without the scope are the same word.

**Subpaths are kept.** `@kingsleyweb/bun-jobs/api/contract` becomes
`@bunnery/jobs/api/contract`.

**The custom condition** `@kingsleyweb/source` becomes `@bunnery/source`.

**Names that appear only in plans:**
- The held bun-views plan's `@kingsleyweb/bun-views` (30 mentions) becomes
  `@bunnery/views`, in `packages/views`.
- These stay as records of packages that never shipped:
  `@kingsleyweb/bun-security-ui` (13), `bun-otel`, `bun-nest-jobs` and
  `bun-jobs-adapters`.

### Each kind of mention

| Kind | Measured | Decision |
|---|---|---|
| Folders | 3,138 package files, 526 example files | **moved** |
| Paths: `packages/bun-<x>`, `examples/bun-<x>`, `../bun-<x>`, paths built from pieces | 1,187 + 894 + 68 + about 16 | **changed** everywhere but evidence and `CHANGELOG.md` history, plans included (a path must stay true) |
| Import specifiers, manifests, `exports`, consumer-check spellings | 6,063 | **changed** to the map |
| Wire and stored names: `x-bun-*` headers, the `bun-jobs`/`bun-cache` key prefixes, the `bun_jobs_`/`bun_cache_`/`bun_security_` tables, `vendor: "bun-jobs"`, the 113 `BUN_*` variables, the `bun-jobs-provider-<platform>` convention and its `"bun-jobs"` manifest field | — | **stay** |
| String values code matches: 43 `"bun-<x>:…"` keys in `lib/` (Nest injection tokens such as `bun-jobs:queue:<name>`, metadata keys, `bun-jobs:canary`, `bun-security:step-up`, store names such as `bun-cache:redis`), 12 logger `name` fields, bun-client's codec names and IndexedDB name, `dialect: "bun-cache"`, `Symbol.for("bun-validate.*")`, benchmark target labels | about 80 in `lib/` | **stay**: API or stored data, and 4.0.0 has no API change. The 32 `Symbol.for` keys that carry the *scope* change with the map |
| Code identifiers (`BunJobs`, `BunQueue`, `BunHttpAdapter`, `JOBS_VERSION`, …) | — | **stay** (API) |
| The `bun-client` command | 178 uses in 84 files | **stays** |
| Error and warning prefixes (`"bun-security: …"` 101, `bun-jobs` 18, `bun-ui` 8, `bun-auth` 7, `bun-client` 1, `bun-cache` 1) | 136 in 47 `lib/` files | **become `"@bunnery/<x>: …"`** |
| Commit scopes | — | **the new folder names** (`feat(jobs)`); `changelog.ts` maps old and new to one heading |
| Public prose: READMEs and guides, site MDX (78 front-matter lines), root, example and template READMEs, example comments, manifest descriptions, site source | about 1,600 in 285 files | **become `@bunnery/<x>`**, outside code fences |
| Internal prose: comments in `lib/`, `app/`, tests, `scripts/`, the playground, benchmarks and templates; internal Markdown; `CLAUDE.md`, `AGENTS.md`, `docs/agentic-setup.md`, the skill, `docs/plans/README.md` | about 2,870 | **become `@bunnery/<x>`**, on comment lines and in Markdown only |
| Strings in tests (titles, values), benchmark labels | about 555 | **stay** (values) |
| Plan prose outside evidence | 3,331 | **stays as written**, with a note and the map at the top of `docs/plans/README.md`. Paths in plans are rewritten |
| Records: `CHANGELOG.md` before 4.0.0, all evidence | — | **stay** |

**Also changing:**
- **"bun-node" becomes "bunnery" in prose** (148 uses in 95 files). This
  covers the root `package.json` name, the site package's name and the VS Code
  extension's display name.
- **The repository URL** becomes `github.com/bunnery/bunnery`.
- **The site:**
  - `SITE.name`, lowercase "bunnery" with the current mark;
  - the header and footer;
  - the search page's title;
  - the cards;
  - `SITE.url`;
  - the npm links.

**Also staying:**
- **The company:** `kingsleyweb.net`, the extension id
  `kingsleyweb.vscode-bun-lint`, the author lines and `LICENSE`.
- **Machine names:**
  - the `bun-node/` checkout and its `../bun-node-<topic>` worktrees;
  - session names;
  - the heavy-run wrapper and its files;
  - `_scratch/bun-node` and `~/.cache/bun-node`;
  - the `bun-node-check` skill's name (its text is updated).

## 2. The measured scope

Measured with `git grep` on the 5,323 tracked files at `6c459608`, 2026-12-05.

| What | Files | Occurrences |
|---|---|---|
| `@kingsleyweb/` | 2,033 | 6,838 |
| … renamed (outside evidence and `CHANGELOG.md`) | 1,940 | 6,091 |
| `bun-node` | 258 | 10,668 (about 9,435 in evidence) |
| … the repository URL `kingsloob1/bun-node` | 64 | 836 (192 in `CHANGELOG.md`) |
| … machine names | | 216 |
| … the product in prose | 95 | 148 |

**The map's targets.** 6,063 occurrences in all; 4,184 are import statements.

| Name | Occurrences |
|---|---|
| `@kingsleyweb/bun-common` | 1,964 |
| `@kingsleyweb/bun-jobs` | 1,105 |
| `@kingsleyweb/bun-security` | 528 |
| `@kingsleyweb/bun-cache` | 484 |
| `@kingsleyweb/bun-nest` | 419 |
| `@kingsleyweb/bun-ui` | 344 |
| `@kingsleyweb/bun-client` | 323 |
| `@kingsleyweb/source` | 288 |
| `@kingsleyweb/bun-auth` | 255 |
| `@kingsleyweb/bun-sql` | 163 |
| `@kingsleyweb/bun-contract` | 160 |
| `@kingsleyweb/bun-views` | 30 |

**Other spellings:**
- regexes `@kingsleyweb\/bun-<x>`: 11 in 7 files. Two are alternations in
  `bun-auth/__tests__/packaging.test.ts`, edited by hand.
- bare `@kingsleyweb`: 16. The `["@kingsleyweb", "bun-jobs"].join("/")` in two
  bun-ui fixtures is edited by hand.
- tarball names `kingsleyweb-bun-<x>-`: 5.
- consumer-check folders `kingsleyweb_bun-<x>`: 1.
- anchors `kingsleywebbun-<x>`: 8. 47 headings name the scope.
- `%40kingsleyweb` and `@kingsleyweb%2f`: 2.

**What the folder move adds:**

| What | Measured |
|---|---|
| Files moved | 3,138 under `packages/bun-*`, 526 under `examples/bun-*` |
| `packages/bun-<x>` | 1,187 in 168 files: 281 in code and config, 234 in Markdown, 672 in plans |
| `examples/bun-<x>` | 894: 96 in code and config, 541 in Markdown, 257 in plans |
| `../bun-<x>` | 68 |
| Paths built from pieces | about 16 (`join("packages", "bun-auth", …)` in the two matrix scripts, `reformat.ts`, a bun-client test, `heavy-run.test.ts`). The script lists every bare `"bun-<x>"` string in code (145 in scripts and tests) for sorting into "path" or "value" |
| The workspaces list, `scripts/typecheck.ts`'s list, `bunfig.toml`'s override globs, the template's `file:` overrides | 10, 24, 4, 2 |
| GitHub links into these folders, in shipped READMEs | 525 (why the move cannot come later: GitHub does not redirect file paths) |
| The site's `Section.package` | dropped: the folder becomes `packages/${slug}`, the display name is read from the manifest |
| `CLAUDE.md`, `docs/agentic-setup.md`, the `bun-node-check` skill | 21, 12 and 8 lines |
| Evidence scripts with old paths | 71 (they stay; evidence is re-run against today's tree before it is relied on) |
| Heavy-run history | 95 of 153 lines keyed by an old folder ([§10](#10-follow-ups-outside-the-repository)) |
| Claude memory files | 63 of 137 name an old path, scope or address ([§10](#10-follow-ups-outside-the-repository)) |

**Other places that need care:**
- **The custom condition:** 295 occurrences in 37 files. 196 are in the ten
  `exports` maps and 65 in the ten `packaging.test.ts`. The maps and
  `tsconfig.base.json` change in one commit.
- **consumer-check and the bundle tests:**
  - the 325 spellings in the ten `consumer-check.json`;
  - bun-ui's `entryIsolation.test.ts`, whose filter becomes `"@bunnery/"`.
- **The site:**
  - the registry stand-in's prefix check and `pages.test.ts`;
  - 83 `bun add @kingsleyweb/…` commands in 63 files;
  - the cards, renamed to `<slug>.png` (home: `bunnery.png`);
  - the footer's npm link, which becomes `https://www.npmjs.com/org/bunnery`.
- **The six generated typed clients** are regenerated. `bun-client generate`'s
  default `clientModule` becomes `@bunnery/client`.
- **Strings that cross a process boundary.** These are
  `@kingsleyweb/bun-jobs/container-entry` (resolved inside a container image),
  `SDK = "@kingsleyweb/bun-jobs/remote"` and the summoned-worker probes. Hosts,
  images and workers must be upgraded together, and the changelog says so.
- **The template:** peer `@bunnery/jobs >=4.0.0 <4.1.0` and dev `~4.0.0`. Its
  name, `bun-jobs-provider-example`, follows the naming convention and stays.
- **The repository URLs** (R2), in 64 files:
  - README links;
  - the manifests' `homepage`, `repository` and `bugs`;
  - about 25 `#NNN` references;
  - a runtime URL in bun-jobs' `lib/providers/local.ts`;
  - bun-jobs' docs-link regex (`__tests__/provider/docsCheck.ts`) with
    `docs.test.ts`;
  - `tools/vscode-bun-lint`, the site, the playground and
    `docs/agentic-setup.md`.

## 3. How the rename is made

`scripts/rename.ts` follows the pattern of `scripts/reformat.ts`. It has five
passes, and each one is a commit of its own.

1. **`--folders`** moves the ten package folders and seven example folders with
   `git mv`, and does nothing else. Every change is then an exact rename, which
   git detects on rebase, blame and `log --follow`.
2. **`--paths`** applies these changes everywhere except evidence and
   `CHANGELOG.md`:
   - `packages/bun-<x>` becomes `packages/<x>`;
   - `examples/bun-<x>` becomes `examples/<x>`;
   - `../bun-<x>` becomes `../<x>`.

   Only complete names match, so `bun-jobs-ui` and `bun-jobs-provider` are left
   alone. The pass also lists every bare `"bun-<x>"` string in code, for a
   person to sort.
3. **`--names`** applies the map to whole names. A name is whole when it is
   followed by something other than a letter, a digit or `-`. It works in this
   order:
   1. the condition;
   2. the eleven names;
   3. the escaped, tarball, folder, anchor and URL-encoded forms;
   4. the bare `@kingsleyweb`.

   Any `@kingsleyweb/bun-…` left over must be on the kept list, or the pass
   fails and names it. The pass never touches `CHANGELOG.md`, evidence, this
   plan or `docs/releasing.md`, which is edited by hand because it holds
   history.
4. **`--prose`** turns a whole `bun-<x>` into `@bunnery/<x>`. It works on:
   - Markdown and MDX outside `docs/plans/` (except its `README.md`);
   - comment lines in `.ts`, `.tsx` and `.sh`;
   - the manifests' `description`;
   - visible strings in `site/src/`.

   It skips a name that is:
   - inside a code fence or a whole quoted string;
   - preceded by `/`, `@`, `.`, `_`, `-` or a letter;
   - followed by `-`, `/`, `_`, a letter, or a `:` with no space after it.

   Headings change, so it also rewrites `#anchor` links, within a file and
   across files.
5. **`--messages`** changes string literals in `lib/` that begin with
   `bun-<x>: ` (with the space) to `@bunnery/<x>: `. That is 136 literals in 47
   files. The 43 key-like literals have no space and are not touched. Messages
   that still contain a bare `bun-<x>` are listed for a hand fix.

**After each pass** the script runs `bun fmt` on the changed files, then checks:
- a second run changes nothing;
- `bun fmt --check` is clean;
- the copied build files are still identical;
- after `--prose`, every code fence equals the old fence with `--paths` and
  `--names` applied.

**`--check`** changes nothing. It fails on any of these:
- a `@kingsleyweb` spelling outside the allowlist;
- any form of `@bunnery/bun-`;
- a complete old path outside evidence and history;
- a line that `--prose` would still change.

A test in `scripts/__tests__/` runs it, so `bun run test:scripts` keeps every
one of these out from then on.

**`--resolve`** is for a rebase that stops on a rename commit:
- On the folders commit, a new file in a moved folder stops with
  `CONFLICT (file location)`. Git has already placed it at the new path, and
  `--resolve` stages it.
- On the other commits, it takes the replayed side, applies that commit's pass,
  formats and stages.

It refuses unless the target is listed in `.git-blame-ignore-revs`.

**Outside the script:**
- `bun install` at the root and in the template, then `--frozen-lockfile` in
  both;
- `bun run gen:client` in the six places;
- `bun run snippets --write` in `site/` if a quoted file changed.

## 4. The PRs

**R0: this plan.**

**R1: folders, paths and names.** About 3,700 moved files and 2,100 edited.
It cannot be split: packages import each other, the workspaces list names the
folders, and the condition must match everywhere at once. Its commits:
1. `scripts/rename.ts` and `scripts/__tests__/rename.test.ts`.
2. `--folders`.
3. `--paths`, with the hand edits it lists:
   - the path pieces;
   - `reformat.ts`'s copied-file set;
   - the site dropping `Section.package`, with a test that each manifest's name
     is `@bunnery/<slug>`.
4. `--names`.
5. Hand edits:
   - the regex alternations and the `join` fixtures;
   - `entryIsolation`'s filter and the registry prefix;
   - `docs/releasing.md`'s generic commands and `pack-guard.ts`'s example;
   - the `--check` test;
   - the note and map in `docs/plans/README.md`;
   - in `CLAUDE.md`: the naming rule, the map and the rebase recipe.
6. Regenerated files: both lockfiles, the six clients, and
   `.git-blame-ignore-revs` (commits 2–4).

**R2: prose, messages, brand, links and domain.** About 750 files, after the
repository transfer. Its commits:
1. `--prose`.
2. `--messages`, with its hand fixes and the test updates the suites show.
3. The brand and the links:
   - `kingsloob1/bun-node` becomes `bunnery/bunnery`, with the `docsCheck.ts`
     regex in the same commit;
   - the 148 uses of "bun-node", each read;
   - the package names;
   - the VS Code display name;
   - `SITE`, the search title and the cards;
   - `site/README.md` and the docs-site plan;
   - `AGENTS.md`, the opening of `CLAUDE.md` and `docs/agentic-setup.md`.
4. `scripts/changelog.ts`'s scope map, with its tests.
5. `--check` extended to prose.

**R3: 4.0.0**, as `docs/releasing.md` describes, plus a section "4.0.0: the
move to @bunnery". The `CHANGELOG.md` entry covers:
- the map;
- "no API change";
- the condition;
- the scoped `Symbol.for` keys, which old and new copies no longer share;
- the message prefixes;
- "upgrade hosts, container images, remote and summoned workers together";
- "compute providers depend on `@bunnery/jobs`";
- the migration command:

```sh
sed -E 's#@kingsleyweb/bun-(common|contract|nest|jobs|ui|cache|client|security|sql|auth)([^a-z0-9-]|$)#@bunnery/\1\2#g'
```

## 5. Order, timing and branches in flight

1. **Done:** both organisations exist.
2. **Now:** R0 merges. `scripts/rename.ts` is written and tested on a branch.
   - **Rehearsal:** run R1 and R2 in full on a branch from the latest
     `develop`, with every gate.
   - Then rebase a copy of each in-flight branch onto it, in scratch worktrees
     and never the originals, and run that branch's tests.
3. **These land:**
   - PR-IT5 and PR-IT6 (auto logout);
   - the ready docs-site PRs;
   - the small fixes.
4. **3.5.0 is published under `@kingsleyweb`.** Each README carries a line at
   the top: "From 4.0.0 this package is `@bunnery/<x>`."
5. **The window opens.** Nothing merges but R1, R2 and R3. The user transfers
   the repository and points `origin` at it.
6. The rehearsed script runs again on the `develop` of that moment. R1, R2 and
   R3 merge back to back.
7. The user publishes 4.0.0. An agent checks it from the registry. The user
   deprecates the old names.
8. The window closes, and late branches follow the recipe below.

**Effort, with the rehearsal done:**
- R1: about a day, mostly gates. The bun-jobs database suite runs alone,
  consumer-check runs ten times, and every site page goes through the wrapper.
- R2: about a day.
- R3: two hours.

### Rebasing a branch over the rename

This recipe goes in `CLAUDE.md`, beside the reformat's.

1. `git rebase <folders commit>^`. Resolve real conflicts by hand.
2. `git rebase <folders commit>`. Edits to moved files follow them. A new file
   in a moved folder stops once with `CONFLICT (file location)`: run
   `bun scripts/rename.ts --resolve`, then `git rebase --continue`. This was
   measured in `docs/plans/bun-ui/evidence/rename-rebase.sh`.
3. `git rebase origin/develop`, running `bun scripts/rename.ts --resolve` at
   each stop.
4. `bun scripts/rename.ts` converts the lines the branch added. Then run
   `--check`, and commit as `chore: rename to @bunnery`.
5. In a fresh worktree, run `bun install`, check that
   `node_modules/@kingsleyweb` does not exist, and run the gate.

## 6. Decisions

All decided by the user on 2026-12-05:

| # | Question | Decision |
|---|---|---|
| Q1 | Package names | short: `@bunnery/<x>` |
| Q2 | Moving users | deprecate with no shims; 4.0.0 is the first `@bunnery` release, with no API change |
| Q3 | The custom condition | `@bunnery/source` |
| Q4 | The repository | `bunnery/bunnery` |
| Q5 | Order | 3.5.0 under `@kingsleyweb` first, then 4.0.0 |
| Q6 | The organisations | both created |
| Q9 | Machine names | stay |
| Q10 | The site header | lowercase "bunnery", current mark |
| Q11 | Package folders | `packages/bun-<x>` becomes `packages/<x>` |
| Q11b | Example folders | they move with the packages |
| Q12 | Message prefixes | `@bunnery/<x>: …` |
| Q13 | The `bun-client` command | stays |
| Q14 | Commit scopes | the new folder names; `changelog.ts` maps both forms |
| Q15 | Public prose | `@bunnery/<x>` |
| Q16 | Internal prose | comments and contributor docs take `@bunnery/<x>`; test strings stay; plan prose stays (paths fixed, map at the top of the index) |
| Q17 | Heavy-run history | old lines are copied under the new keys |

## 7. What only the user can do

| Step | When |
|---|---|
| ~~Create the npm and GitHub organisations `bunnery`~~ | done 2026-12-05 |
| Publish 3.5.0 under `@kingsleyweb`, with the README notice | before the window |
| Transfer `kingsloob1/bun-node` to `bunnery` and rename it `bunnery`. Check branch protection and access, and install any GitHub App the repository uses on the org. Never create `kingsloob1/bun-node` again, or the redirects stop. | the start of the window |
| `git remote set-url origin git@github.com:bunnery/bunnery.git` in the main checkout. This moves every worktree on this machine. Then one `gh` read and one harmless write, to confirm. | right after the transfer |
| `bun scripts/publish.ts --dry-run`, then `bun scripts/publish.ts` | after R3 merges |
| Deprecate the old packages (commands below), each with a fresh `--otp`, then check with `npm view <name> deprecated` | once 4.0.0 is checked from the registry |
| The repository's description and website, and the npm org's profile | after publishing |
| Attach `bunnery.kingsleyweb.net` to the site in Cloudflare, and add it to Search Console and Bing | when the site goes live |
| Go-ahead for the [§10](#10-follow-ups-outside-the-repository) follow-ups | after R1 merges |

The deprecation commands. For each of the ten:

```sh
npm deprecate @kingsleyweb/bun-<x> "renamed to @bunnery/<x> (4.0.0 is 3.5.0 renamed): bun add @bunnery/<x> and import from @bunnery/<x>"
```

Then the two retired UIs:

```sh
npm deprecate @kingsleyweb/bun-jobs-ui "moved into @bunnery/ui: import from @bunnery/ui/jobs"
npm deprecate @kingsleyweb/bun-api-docs-ui "moved into @bunnery/ui: import from @bunnery/ui/docs"
```

The `releases/3.0.x` branch keeps the old names, for security fixes only.

## 8. How it is proved

On the R1 and R2 branches, in a fresh worktree after `bun install`:

1. **The guard.** `bun scripts/rename.ts --check` and `bun run test:scripts`
   pass. `ls packages/bun-* examples/bun-* node_modules/@kingsleyweb` finds
   nothing. After R2, `kingsloob1/bun-node` appears only in history.
2. **The passes are exact.**
   - Every pass is idempotent.
   - The fence check holds.
   - `git diff -M --name-status` of the folders commit shows only `R100`
     lines.
   - Every `#anchor` link resolves.
   - The changed headings, the front matter and the list of path pieces are
     read in full.
3. **Rebasing works.** `scripts/__tests__/rename.test.ts` builds a throwaway
   repository. A branch in it:
   - edits a file that moves;
   - adds a file in a moved folder;
   - adds an old import and a README line;
   - changes a line the names commit also changes.

   After the recipe, everything sits at its new path with the new names,
   `--check` is clean, and `git log --follow` keeps the history. The rehearsal
   also rebases a copy of each real in-flight branch.
4. **Types:** `bun scripts/typecheck.ts` is clean.
5. **Every package:** `bun run check`, `lint`, `format:check` and `test` pass
   in all ten.
   - jobs: `test:seeded`, plus one exclusive full run with the database URLs.
   - ui: its seeds and `domLeak.test.ts`.
6. **Packaging:**
   - `bun scripts/consumer-check.ts packages/<x>` for all ten, every cell `OK`;
   - `bun scripts/publish.ts --dry-run --allow-dirty --skip-whoami`.
7. **Generated clients:** `bun run check:client` in the six places.
8. **The rest:**
   - the scripts' tests, lint and format checks;
   - the root format check;
   - the template's gate;
   - the eight `examples/*` lint and format checks;
   - the jobs and ui `run-all.ts`;
   - the playground;
   - `benchmarks/` lint;
   - `tools/vscode-bun-lint`'s test.
9. **The site:**
   - every gate, and every page;
   - in `dist/`: no `kingsleyweb` except `bunnery.kingsleyweb.net`, no
     `bun-node`, and no `@bunnery/bun-`.
10. **A fresh consumer:**
    - pack all ten, then `bun init` and `bun add` the tarballs;
    - import every root and the peer-scoped subpaths, then run the file and
      type-check it;
    - `bunx @bunnery/client generate --help` runs;
    - `grep -ri -e kingsleyweb -e '@bunnery/bun-' node_modules/@bunnery` finds
      nothing.
11. **The migration command works:** run it on a copy of `examples/` as of
    3.5.0, install the 4.0.0 tarballs, and type-check with no hand edits.
12. **4.0.0 is 3.5.0 renamed:** unpack both tarballs of each package, apply the
    map, the prefixes and the URL to the 3.5.0 copy, and diff. Only prose may
    differ.
13. **After publishing:**
    - `npm view @bunnery/<x> version` prints 4.0.0 for all ten;
    - step 10 again, installed from the registry;
    - only then deprecate, and check all twelve messages.

## 9. Risks

- **A missed path piece.** A path built from pieces escapes both passes. The
  list of bare strings, the type check, the gate and the rehearsal catch it.
- **A value changed by mistake.** The lookarounds, the fence and quoted-value
  exclusions, the fence check and the sorting of bare strings guard against
  it, and so do the tests that pin those values.
- **Late branches.** The recipe, the rebase test and the rehearsal cover them.
  A stale `node_modules/@kingsleyweb` can pass locally, so proof step 1 looks
  for it.
- **The window holds other sessions up** for about two and a half days.
- **Users must migrate.** They get the map and the tested `sed`. Mixing old and
  new copies duplicates common: `instanceof` checks and the scoped `Symbol.for`
  keys are not shared, so the changelog says to move every package at once.
- **Messages change.** Error codes and classes stay.
- **Anchors change.** 47 headings with the scope and 18 public headings change,
  and external links to npm README anchors break.
- **Things across a process boundary.** Container images and remote, summoned
  and third-party workers must move with the host.
- **The redirects can break.** A new `kingsloob1/bun-node` would end them.

## 10. Follow-ups outside the repository

With the user's go-ahead, right after R1 merges:

- **The Claude memory files.** 63 of 137 name an old folder (238 path
  mentions), the old scope or the old address. Update them with the same map,
  and review the diff before saving.
- **The heavy-run history (Q17).** One append-only `awk` over
  `/tmp/claude-1000/bun-node-heavy-history.tsv` copies the 95 lines keyed by
  an old folder, with the key rewritten, appended with `>>`. Confirm the result
  with `bun-node-heavy-run.sh --stats bun run test` in `packages/ui`.
- **`~/.claude/skills/nestjs-conventions/SKILL.md`**, which names
  `@kingsleyweb/bun-nest`.
- **The VS Code extension:** reinstall it only if its new display name should
  show.
