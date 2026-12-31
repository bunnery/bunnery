# Writers' brief: the extended guides

This brief is for each writer agent of the [extended guides plan](guides-extended.md).
The coordinator (main) gives you this file and one part: its package, its
pages, and the evidence file that holds their rows. This brief is the
procedure. The rules it follows are [`site/WRITING.md`](../../../site/WRITING.md),
for the voice and what a page holds, and [`site/README.md`](../../../site/README.md),
for how a page is added and checked. Read both before your first page.

The user's decisions that bind every page (2026-12-26):

- All 522 pages go in before 4.4.0, in the waves and parts of the plan's §5.2.
- "Move from" pages that name other libraries are written. They map the other
  library's documented API onto ours and claim nothing else about it.
- The two comparison pages, `/jobs/compare/` and `/common/compared/`, quote
  only figures from the committed benchmark baselines
  (`packages/jobs/bench/baselines/`, `benchmarks/baselines/`,
  `packages/cache/bench/baselines/`). Each figure comes with the date it was
  recorded and each library's version. Nothing is benchmarked again, and the
  word "faster" never appears without a number beside it.
- Pages that need a third-party service (Google or GitHub sign-in,
  Turnstile, reCAPTCHA, hCaptcha, Upstash, DeepL, an LLM, Railway, a cloud
  provider) are written. Each has a "You will need" line, placeholder keys,
  code that compiles, and its "You should see" blocks marked not run (§3).
- The menu groups are the plan's §10, new and split groups included.

## 1. Before you start a part

1. Take a fresh worktree from the base main gives you (develop, or the part
   before yours when they stack), beside the checkout:
   `git worktree add -b docs/guides-<part> ../bunnery-guides-<part> <base>`.
   Then run `bun install --frozen-lockfile` at the root and in `site/`.
2. Read your part's rows in the evidence file, and §10's entries for your
   package: address, title, Ck, size and value.
3. **Read every page your new pages would overlap** before you write. The
   research read headings, not every page body (§9). Link to a use case
   another page already covers; don't write it again. A page that turns out
   to need a server or a key becomes "Ck no" and says what it needs.
4. Read the README section and the `examples/<package>/` file the row builds
   on. A page states what the package does on develop, never what it might do.

## 2. One page, step by step

### The address

The page is `content/<section>/<page>.mdx`:

- a task is `how-to/<task>`;
- an idea sits at the top level;
- moving from another library is `how-to/move-from-<library>`;
- testing is `how-to/test-…`.

Use kebab-case. **An address is permanent once it is live.** Take §10's
address, and if you must change one before it goes live, tell main.

### The front matter

```yaml
---
title: Run cron jobs in NestJS on Bun
navTitle: Cron jobs
description: Schedule a NestJS method to run every night at two, or every five minutes, with @bunnery/nest's @Cron decorator on Bun, and see each run in the log.
related:
  - /jobs/schedules/
  - /nest/jobs/
---
```

- **`title`** is the search a reader types, in 25 to **50 characters**. The
  build adds ` | bunnery` and caps the whole `<title>` at 60. A title that
  names `@bunnery/<x>` gets no suffix and may run to 60.
  - It is unique on the site.
  - No other title may have the same search words. Take out the package's
    name, "bunnery", "Bun", "in", "on", "with", "a", "an" and "the"; the
    words left must differ from every other title's. Two titles that each
    name a different package count as two searches.
  - The rows' titles were checked against each other. The build checks
    again, so a retitle is caught.
- **`navTitle`** is one to four words, and no other guide in the section
  has it.
- **`description`** is **140 to 160 characters**, counted by script, never
  by eye. Say what the page shows and who it is for, and add what the title
  cannot. It is unique on the site.
- **`related`** names two to four other pages, six at most, by address. The
  build draws them under "Related guides" at the foot of the page.
  - Pages in other packages are the ones most worth naming, because readers
    arrive from searches that span two packages.
  - Every address must be a page on develop or in your own part. A page
    that is not written yet goes in the text as a link (§4), never in
    `related`.
- **`heading`** is used only when the `h1` must read differently from the
  title. The build refuses any other key.

### The body

The parts of `WRITING.md` rule 19 come in this order; leave out the ones
that do not apply:

1. the opening: the problem, then what the reader will have;
2. the everyday comparison, on an idea page;
3. when to use it;
4. the steps, with one whole file each;
5. what the important lines do;
6. go live;
7. not working;
8. **`## Next`**.

**Every guide needs `## Next` with at least one link under it.** The build
refuses a guide without one. Link the page a reader goes to next. On a
"With other packages" page, link the other package's idea page too.

### The files

Every file a reader copies is a whole file, imports included, in
`examples/docs/<section>/<page>/<file>`. The page shows it with `from=`:

````md
```ts title="server.ts" from="examples/docs/nest/how-to/schedule-cron-jobs/server.ts"
```
````

Write the file, then run `bun run snippets --write` in `site/` to copy its
text into the page.

- **Lines under 60 characters** (rule 12). To shorten a line, name a part
  of it first rather than breaking it by hand.
- **Fast under the JIT and compiled**: follow the patterns of
  `/common/fast-under-aot/`. Do setup outside the handler, keep objects to
  one shape, read options once, and use native APIs. Readers copy this code.
- **Placeholders look like placeholders**: `replace-me-with-32-random-characters`,
  `example.com`, `203.0.113.7`, `ada`. Never a fake that looks like a real
  key (`sk_live_…`).
- **A guide's code imports its own section's package.** A page whose code
  uses only another package goes in that package's section, or in its own
  section's "With other packages" group. The build refuses a page that is
  in neither.
- **A page in "With other packages" links to every package its code
  imports**, in its text or its `related`. The build refuses a page that
  misses one.
- **A package the root `node_modules` lacks** is a new dependency: stop and
  ask main. A guide whose packages clash with the repository's becomes a
  project of its own, like the arktype 3 example in `site/README.md`.
- **A file that runs in the browser** is left out of
  `examples/docs/tsconfig.json` and checked by
  `examples/docs/browser/tsconfig.json`. Ask main before you touch either.

### What the reader runs, and sees

Show a block titled `Terminal`, then one titled `You should see` that holds
exactly what the commands print. The run check follows the page in an empty
folder, in the order a reader acts: make the project, write the files, run
them.

- Use port 3000 for the app and 4000 for a second server. Each becomes a
  free port when the check runs.
- `bun add @bunnery/…` installs this checkout's own packages.
- The output must be the same on every run. Keep dates, ids and timings out
  of what is compared, or print them in a form that does not change.

## 3. Pages that need a server or a third-party service

**A page that needs Redis, Postgres, MySQL, MongoDB, Chrome or S3** is
"Ck no".

- Its files are still in `examples/docs/` and still type-checked.
- Its prose names the server it needs and how to start one (`docker run …`).
- It points to the runnable example in `examples/<package>/` that the
  examples gate runs on that server.

**A page that needs a third-party service** follows five rules:

1. **A "You will need" line** comes straight after the opening paragraph.
   It names each account and key, and where to get it:

   > **You will need** a Google Cloud project with an OAuth client
   > (Google's "Create credentials" page), and its client id and secret.

2. **Placeholder keys** in the code, read from the environment, with the
   variable names given in the prose: `process.env.GOOGLE_CLIENT_ID ?? "replace-me"`.
   Cloudflare and hCaptcha publish test keys that always pass. Use them
   where they exist, and say that they are test keys.
3. **The code compiles**, like every page's (`bun run snippets`,
   `bun scripts/typecheck.ts`).
4. **The blocks that need the service are marked not run** (decided by
   main, 2026-12-26). Put `needs="<what>"` on the `Terminal` block and on
   the `You should see` block after it:

   ````md
   ```sh title="Terminal" needs="a Google OAuth client"
   bun server.ts
   ```

   ```txt title="You should see" needs="a Google OAuth client"
   Listening on http://localhost:3000/
   ```
   ````

   - `bun run pages` skips those two blocks, names the skip for the page,
     and counts every skipped block in its summary.
   - The build refuses a `needs=` block on a page that has no "You will
     need" line.
   - The attribute shows nowhere: not in the HTML and not in the Markdown
     copy.
   - Mark only the blocks that need the service. Blocks before them, such
     as `bun init` and `bun add`, stay checked.
5. **Keep every local part checked**: a test key, a fake provider
   (`fakeCaptchaVerifier`), a mock server on port 4000.

## 4. The shared files

Several writers work at once, each on a different package, and main lands
the parts one at a time. Edit these shared files only as the table says:

| File | Rule |
|---|---|
| `site/src/sections.ts` | Edit only your own package's `menu`. Add your pages to the groups §10 names, create the new groups §10 lists, and move existing pages into them. Never touch another package's menu, or `about`, `job` or `gives`, without main. When main rebases, a conflict is two menus' lines: both are kept |
| `site/planned.json` | **Through main only.** To link to a page another part will write, send main a one-line request: `planned.json: add /jobs/how-to/use-redis/ (linked from /cache/how-to/use-redis/)`. When you write a page that is listed there, tell main to remove it |
| `site/content/words.mdx` | **Through main only.** Send each new word as one line with its one-sentence definition (`WRITING.md` rule 8). Main commits the words once per wave |
| `site/content/<section>/reference.json` | No writer edits it |
| `plugins/bunnery/skills/bunnery/references/*.md` | No writer edits them. The skill lists only live pages, so main rebuilds it after each wave's deploy: `published.json` and the output of `bun scripts/build-skill.ts`, committed together |
| Another package's pages | When another package's idea page should link to your "With other packages" page, ask main for that one line |
| `site/src/known.ts` | Never add a page to it. When you fix a listed page, delete its line in the same commit |
| `examples/docs/tsconfig.json`, the root `package.json` and `node_modules` | Nobody edits them: ask main |

## 5. The gate for each part

In `site/`, after `bun install --frozen-lockfile`:

```bash
bun run lint && bun run format:check
bun run snippets                       # same text, types, nothing untested
bun run pages <section>/<page>         # each new or changed page, run directly
bun run test                           # Chrome included
bun run build                          # the audit and the page rules
```

From the root:

```bash
bun scripts/typecheck.ts               # examples/docs is a project
bun scripts/build-skill.ts --check     # clean: a new page changes nothing until it is live
bun scripts/docsSync.ts                # clean: no package code changed
```

Run `bun run pages` on your own pages only, one at a time, directly. The
whole site's `bun run pages` is main's job, once per wave, through the
heavy-run wrapper. Quote what ran, for example "9 pages run, 3 blocks
skipped for outside services", not "green".

## 6. Rules with no exceptions

- **No plan, part or issue name** in a page, a title, a description, a file
  or a message. That means no "§", no "Q3", no "part JOBS-2", no "#1234",
  and no link into `docs/plans/`. The build refuses a plan citation.
- **No partner organisation, customer or real person** in a page or a
  file. Use made-up names and the address ranges set aside for
  documentation.
- **No attribution** in commits or PR bodies: no co-author trailer, no
  "Generated with" line, no session link. Before each commit, run
  `grep -i -E "claude|anthropic|co-authored-by"` on the message and remove
  any hit that is attribution.
- **Commits are signed, after the secret scan**:
  `bash ~/.cache/bun-node-b8/tools/scan-staged.sh && git commit -q -S -F msg`.
  Never push, open a PR or merge without main.
- **Never `git stash`**: the stash is shared across worktrees. Kill only
  your own processes, by PID.
- **Stop on a page that cannot be made true**, such as one where the README
  says one thing and the package does another. Report it to main; don't
  write around it. Send any package bug you find to main, who passes it to
  the bugs agent. A bunnery bug is filed on bunnery/bunnery under the
  maintainer's rules.

## 7. The report for each part

Send it to main once the part is gated. It holds:

- the commit hashes;
- each page's address and title;
- the gate's figures: pages run, blocks skipped, snippets, build;
- the one-line requests for `planned.json` and `words.mdx`;
- the pages left "Ck no", and why;
- any page of another package that should link to yours;
- anything that looked wrong in a package.
