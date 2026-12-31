# The documentation site

bunnery.kingsleyweb.net: MDX pages in `content/`, rendered to static files by our
own generator on Bun and React ([plan](../docs/plans/docs-site/README.md)).
`bun install --frozen-lockfile`, then `bun run dev` serves it on port 4321.

Putting it live is one command, `bun scripts/deploy.ts --to cloudflare`
(`--dry-run` to see the plan): see "Deploying the docs site" in
[`docs/releasing.md`](../docs/releasing.md#deploying-the-docs-site). `deploy/`
holds the hosts' files; the build never reads it.

A deploy to the site's own address adds the pages it put live to
`published.json`, and then rebuilds the agent skill's reference files, which
list every live page (`bun scripts/build-skill.ts` from the root): commit the
two together. From then on, a build that loses one of those pages fails until
`redirects.json` says where it went.

## For AI assistants

Every written page has a Markdown copy beside it (`/common/routing.md` for
`/common/routing/`), and a "Copy page as Markdown" button with a "View as
Markdown" link under its heading. The build makes, from those copies
(`src/llms.ts`):

- `/llms.txt`, the list of every page by package, following
  [llms.txt](https://llmstxt.org), and `/llms-full.txt`, every page in one file
  in the menus' order, each under its title and `URL:`;
- the same two files for each package, such as `/common/llms.txt` and
  `/common/llms-full.txt`, which `/llms.txt` links.

Each package's "AI agents" page (`/<slug>/ai-agents/`) is made by the build
from the bunnery agent skill in `plugins/bunnery/skills/bunnery/`
(`src/agents.ts`): its check list is the `## Pitfalls` section of the skill's
`references/<slug>.md`, read on every build, so a change to the skill reaches
the site with no copying. The build fails when that file or section is gone,
and when the check list on `/ai-agents/` (`content/ai-agents.mdx`) no longer
names the skill's top pitfalls (SKILL.md's "Pitfalls that cost the most"), in
order.

A new page reaches all of them through the menu in `src/sections.ts`. The audit
fails a page missing from any of them, a broken link and a plan citation; their
sizes are printed after `bun run build`, with a note on any file over 1 MB, and
never fail it.

## How to add a guide

A guide touches its own files, and one line of a shared one. Several people
can write guides for different packages at once without meeting.

1. **The page:** `content/<section>/<page>.mdx`, where `<section>` is the
   package's `slug` in `src/sections.ts` (`security`, `common`, `jobs`, …).
   Start from [`content/security/quick-start.mdx`](content/security/quick-start.mdx).
2. **Its files:** every file the reader copies goes in
   `examples/docs/<section>/<page>/`, at the repo root, and the page shows it with
   `from`:

   ````md
   ```ts title="server.ts" from="examples/docs/security/quick-start/server.ts"
   ```
   ````

   Write the file, then run `bun run snippets --write`: it copies the file's
   text into the page. A file can also show part of an existing program, the
   lines between `// #region <name>` and `// #endregion`:
   `from="examples/security/05-limits/limits-and-counted-rules.ts#<name>"`.
   A file the page's own command writes, such as `bun-client generate`'s
   `api.gen.ts`, is kept in the folder so it type-checks, needs no block, and
   ends in `.gen.ts`; regenerate it with the page's command when it changes.
3. **What the reader runs, and sees:** a block titled `Terminal`, then one
   titled `You should see` with exactly what it prints. The run check follows
   the page, so write it in the order a reader acts: make the project, write
   the files, run them.
4. **The menu:** add the page's name to its section's `menu` in
   `src/sections.ts`. That is the one shared line. If the page was linked
   before it existed, also remove it from `planned.json`.
5. **Check it:**

   ```sh
   bun run snippets                  # same text and types, every page
   bun run pages <section>/<page>    # follow your page as a reader
   bun run test && bun run build
   bun scripts/typecheck.ts          # from the repo root: examples/docs is a project
   ```

Nothing else needs registering: every check finds every page.

## How a package adds its reference pages

A package's reference pages (`/<section>/reference/<topic>/`) are made from
its README at every build ([plan §7](../docs/plans/docs-site/README.md#7-reference-pages-and-the-readmes)).
Nothing is copied, so a page cannot drift from the README.

1. **The list:** `content/<section>/reference.json`, an array with one entry
   a page. `from` names the README headings it shows, in order, by GitHub's
   anchor for them:

   ```json
   [
     {
       "url": "/security/reference/lists/",
       "title": "Allow and deny list options",
       "navTitle": "Lists",
       "description": "Every field of a @bunnery/security list entry: …",
       "intro": "Every field of an entry in the policy's `lists`. For a guided example, read [Block or allow an IP address in Bun](/security/allow-and-deny/).",
       "from": ["packages/security/README.md#lists"]
     }
   ]
   ```

   `intro` is the page's opening paragraph, in Markdown; link it to the guide
   a reader should start from. The title follows [`WRITING.md`](WRITING.md)
   rule 16.
2. **What a heading brings:** its text and its sub-headings, down to the next
   heading of its level or above. A sub-heading another page names goes to
   that page instead, so a long section can be split. The first heading
   becomes the page's `##`, and the rest move with it.
3. **Every section has a page.** Once one heading of a README is named, a
   section of it that no page shows fails the build, and so does a named
   heading that is gone. The README's title and the text before its first
   `##` are its introduction, and belong to no page. A heading with no text
   of its own, only sub-headings (`## Feature guide` straight above
   `### BunRouter`), is a group: it needs no page, and a link to it goes to
   its first sub-heading.
4. **The menu:** add each page to its section's `menu` in `src/sections.ts`
   (`"reference/lists"`), as for a guide.
5. **Links are fixed for you:** a link to a heading another page shows goes
   to that page; a link to a file in the repository goes to GitHub. A link
   to a heading the README does not have fails the build. An HTML anchor on
   a line of its own (`<a id="name"></a>`) is dropped, and a link to it goes
   to the heading of its section. Anchors are GitHub's, so a heading that
   ends in a code span such as `{ kind }` has one that ends in a hyphen.
6. **Check it:** `bun run build`, and `bun test __tests__/reference.test.ts`.
   A reference page is plain Markdown, where `<` and `{` are text, so its
   code is not run or compiled by `snippets` and `pages`. `bun run dev`
   rebuilds when `reference.json` is saved, not when the README is: save the
   list again, or restart it.

## The rules the checks hold a page to

| Check | Command | What fails |
|---|---|---|
| **Same text** | `bun run snippets` (also in `bun run test`) | a `from` block that differs from its file or region; a `from` outside `examples/` |
| **Types** | `bun scripts/typecheck.ts`, `bun run snippets` | a file in `examples/docs` that does not compile; a `ts` block with no `from` that does not compile on its own; a `twoslash` block that does not compile (`bun run build`) |
| **Nothing untested** | `bun run snippets` | a `js` block with no `from`; a file in `examples/docs/<section>/<page>/` that no page shows |
| **It runs** | `bun run pages` | a command that fails, or prints something other than its `You should see` block |
| **No internal references** | `bun run build` | a page that cites a plan, the README text of a reference page included: "plan §3.5", "(plan Q8)", "evidence E2", "storage.md §4", a "sub-plan", a PR name such as "PR-C1", or a link into `docs/plans/`. Say what the reference meant, or link a README section or a page here. The pattern is `PLAN_CITATION` in `scripts/docsCheck.ts`, which the READMEs' own test reads too; an RFC's "§" and a hosting "plan" pass |

**The page rules** (`src/standards.ts`), which `bun run build` and `bun run
audit` hold every page to, beside the table above:

| Rule | What fails |
|---|---|
| Description length | under 140 letters, and under 120 on any page; over 160 already fails |
| Title length | a title under 25 letters before ` \| bunnery`, such as "Bans" |
| A description that says more | one whose words are more than 70% its title's, in order: the title with a few words added |
| Menu names | two guides of one section with the same `navTitle` (a reference page may share its guide's) |
| One search, one page | two titles with the same words once the package's name, "bunnery", "Bun", "in", "on", "with", "a", "an" and "the" are taken out, unless each names a different package |
| A way on | a guide (not a package's own page, its mistakes or its reference) with no `## Next` and a link under it |
| Cross-package links | a page in a "With other packages" group whose text links to no page of a package its code imports |
| The right section | a guide whose code imports other @bunnery packages and not its section's, outside "With other packages" |

Pages that fell short when a rule arrived are listed in `src/known.ts`, one
list a rule. A list only shrinks: a page not on it fails on its first
finding, and a listed page that passes, or is gone, fails until its line is
deleted. Fix the page rather than add it there.

**What the build adds to a page:**

- **Related guides**, from a page's `related:` list (`WRITING.md` rule 20):
  at its foot, in its Markdown copy and in the llms files. Each address must
  be a page; the build refuses one that is not, the page itself, one named
  twice, and more than six.
- **"Used with other packages"** on each package's own page: the guides of
  other packages that link to one of its pages, in their text or their
  `related:`, by package. Nothing to write: link the page and it appears.
- **Structured data** (`facts()` in `src/layout.tsx`): on a guide a
  `TechArticle` with its first and last dates (from git), the package it is
  `about` (a `SoftwareSourceCode`), the site it `isPartOf`, the Bun it needs
  (`dependencies`, from the packages' `engines.bun`) and, on a quick start,
  a course step or a reference page, its `proficiencyLevel`; on a package's
  own page an `ItemList` of its guides in the menu's order. Its Open Graph
  tags carry the page's own title in `og:image:alt`, and
  `article:published_time`, `article:modified_time` and `article:section`.
- **The menu**: the reader's own package opens with every group in it, and
  every other package starts closed under its name. Every link is in the
  HTML either way, and a package opens from its name, with the mouse or the
  keyboard.

How the run check reads a page (`src/pages.ts` has the details):

- It starts in an empty folder, with a home folder of its own (none of your
  machine's `~/.npmrc`, `bunfig.toml` or install cache).
- A `Terminal` block's lines run one at a time; `cd <folder>` on its own line
  moves the reader. Output is stdout and stderr together, compared line by
  line, without colours or trailing spaces.
- A command with a `You should see` after it must print exactly that. One that
  is still running once it has, such as a server, keeps running until the page
  ends. A command with nothing to see must finish with status 0.
- Any other block with a `title` is a file, written into the current folder
  when the reader reaches it.
- `bun add @bunnery/…` installs this checkout's packages, packed on the
  spot by a registry on 127.0.0.1 that sends every other package on to npm.
  So a guide is checked against the code it documents, and needs the network
  for everything else.
- A `Terminal` block, or a `You should see` block, with `needs="<what>"`
  needs an outside service (a Google account, a CAPTCHA key, a paid API) and
  is not run: ```` ```sh title="Terminal" needs="a Google OAuth client" ````.
  The page's summary names what was skipped, and the last line counts the
  blocks skipped for outside services. Mark only the blocks that need the
  service; the page's files are still checked by `bun run snippets`. The
  build refuses a `needs=` block with no `**You will need**` line before it,
  and the mark shows neither in the HTML nor in the Markdown copy.
- Ports 3000 and 4000 in a file, a command or a result each become a free
  port. Use 3000 for the app, and 4000 for a second server beside it.
- In `<Tabs>`, each tab is followed: the first tab of every group, then the
  second, and so on.
- A `Terminal` or `You should see` block that repeats another page's, as the
  home page does, says so: `from="site/content/security/quick-start.mdx"`.
  That page must have the same block, and runs it.
- Runs are made beside the checkout, in `../_scratch/bunnery/docs-pages/`
  (`--dir` or `DOCS_PAGES_DIR` to move it), and removed when they end.

A page takes about 7 seconds. While writing, run your own page; run the whole
site, `bun run pages`, through the heavy-run wrapper.

**A package a guide needs** must already be in the root `node_modules` for
`examples/docs` to type-check (NestJS and the validation libraries are). A new
one is a new dependency of the repository: ask first.

**A guide whose packages clash with the repository's** (another major, or a
tool that pins one version) makes its folder a project of its own, as
`examples/docs/client/how-to/bundle-arktype-schemas/` does for arktype 3:
a `package.json` (`private`, exact versions, `trustedDependencies: []`), a
committed `bun.lock`, and a `tsconfig.json` extending the base. List it in
`scripts/typecheck.ts`, leave it out of `examples/docs/tsconfig.json`, and add
it to the frozen-install lists (`CLAUDE.md`, `docs/agentic-setup.md`). Its
`package.json`, `bun.lock` and `tsconfig.json` need no page.

**A "Move from another library" guide** keeps its files in
`examples/docs/move-from/<section>/<page>/`, a project of that shape shared by
every such guide: the libraries a reader moves from (cache-manager, Keyv,
lru-cache, BentoCache, cacheable, …) are its dependencies, pinned exactly,
never the repository's. A library a new guide needs is added there, with its
`bun.lock`, and asked for first like any dependency. Its `bunfig.toml` turns
off peer installs: a peer such as `@nestjs/common` resolves from the
repository's `node_modules`, since a second copy would be a second type to
TypeScript. Its `libraries.ts`
imports one type from each, so a library that stops resolving fails the type
check before a page does.
