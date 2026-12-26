# The documentation site: bunnery.kingsleyweb.net

Status: **plan written 2026-12-05** against `develop` at `1f448a12`
(3.4.0). D1, the site itself, is built in `site/`; D2, the checks that keep its
code true, in `site/` and `examples/docs/`. The tool and the host are decided ([§12](#12-decisions)).
Issue: [#976](https://github.com/bunnery/bunnery/issues/976).

## In plain words

Today, someone who finds `bun-security` on npm gets one page of 1,817 lines.
This plan gives them a website instead. It starts with a five-minute guide,
teaches one idea at a time, and shows what each example should print.

**How it is built.** The pages are written in MDX, which is Markdown plus a few
building blocks such as tabs. A small program in this repository turns them
into ordinary web files. It uses Bun, React, and three well-known tools: one
compiles the pages, one colours the code, and one makes the search. This is close
to what Bun now does for its own docs.

**No lock-in.** The result is a folder of files that any web server can send.
Nothing in it needs a particular company. We proved this by building the same
two pages with two other tools, changing almost nothing in the pages.

**Why not a ready-made docs tool?** We tried the best two. Ours was the lightest
by far: a page loads 1 KB of script, against 41 KB and 305 KB. The price is that
we look after about 1,500 lines of our own code. If that ever becomes a burden,
the pages can move to Astro Starlight in a few days.

**Examples cannot go stale.** A check follows each guide as a reader would. It
runs the code and compares what it prints with what the page says. A first
version of that check works.

**Order.** First the site with bun-security, then bun-common, bun-auth and
bun-jobs, then the rest.

**What we need from the maintainer:** a Cloudflare sign-in and two search-engine
sign-ups, around go-live.

## Contents

1. [What binds this plan](#1-what-binds-this-plan)
2. [Prior art](#2-prior-art)
3. [The tool](#3-the-tool)
4. [Where it can be hosted](#4-where-it-can-be-hosted)
5. [Content](#5-content)
6. [Code that cannot go stale](#6-code-that-cannot-go-stale)
7. [Reference pages and the READMEs](#7-reference-pages-and-the-readmes)
8. [Search engines](#8-search-engines)
9. [Design](#9-design)
10. [Where it lives, and releasing it](#10-where-it-lives-and-releasing-it)
11. [Stages](#11-stages)
12. [Decisions](#12-decisions)
13. [What is unproven](#13-what-is-unproven)

The [evidence](evidence/README.md) has the survey with its sources, the three
spikes and their figures. The finished sample page is
[`sample/security/quick-start.mdx`](sample/security/quick-start.mdx).

## 1. What binds this plan

The user's answers:

- **No vendor lock-in.** The output is static files any host or plain web server
  can serve. No host-only feature in the content or the build. The content can
  move to another generator.
- **MDX**, if it fits. It does.
- **React libraries** surveyed ([evidence](evidence/README.md#the-survey)).

Four rules follow from the first one, and the build enforces them:

1. A page uses only Markdown, GitHub's tables, fenced code, Mermaid diagrams and
   three components: `<Tabs>`, `<Tab>` and `<Note>`. A page has no `import` and
   no JavaScript expression.
2. The code a page shows is written out in the page, so the page is complete on
   its own. [§6](#6-code-that-cannot-go-stale) keeps it equal to the tested file.
3. Links inside the site are plain addresses (`/security/rate-limits/`).
4. The build writes files and nothing else. A host's own settings live in one
   `deploy/` folder that the build never reads.

## 2. Prior art

**Bun's own docs** ([bun.com/docs](https://bun.com/docs/installation)),
looked at on 2026-12-05:

- The pages are MDX files in the [public repository](https://github.com/oven-sh/bun/tree/main/docs),
  since [oven-sh/bun#24201](https://github.com/oven-sh/bun/pull/24201).
- Mintlify, a hosted docs service, still rendered them on 2026-08-30
  ([oven-sh/bun#40929](https://github.com/oven-sh/bun/issues/40929)). The live
  page no longer shows signs of it. It is server-rendered React of their own,
  with Shiki and Pagefind. We found no public source for that renderer, and no
  stated reason for the change.
- Each page has its own preview image, a canonical link, structured data and a
  Markdown copy (`/docs/installation.md`). There is an
  [`llms.txt`](https://bun.com/llms.txt), a list of the pages for AI assistants.
- The installation page loads about 108 KB of script.
- Their [voice guidelines](https://github.com/oven-sh/bun/blob/main/docs/project/contributing.mdx)
  are short and good. Ours start from them.

#40929 is a useful warning: the `llms.txt` links were broken, and only the
hosted service could fix them.

**Others:**

| Site | Built with | What to copy |
|---|---|---|
| [React](https://react.dev/learn) | their own site | "You will learn" at the top, and the result shown beside the code |
| [Astro's tutorial](https://docs.astro.build/en/tutorial/0-introduction/) | Starlight | one project built up across a whole course |
| [Hono on Bun](https://hono.dev/docs/getting-started/bun) | VitePress | numbered steps from nothing to a running server |
| [Elysia's tutorial](https://elysiajs.com/tutorial/) | VitePress | learning by doing. Theirs runs in the browser; ours cannot, because our packages need Bun |
| [Zod](https://zod.dev/basics) | Fumadocs, by its markup | one idea per page, with the code first |

**What we copy from all of them:** pages in the repository beside the code,
rendered by us, with a Markdown copy of each page and an `llms.txt`.

**What we do differently:** every command is followed by what you should see,
and a test proves it.

## 3. The tool

### The choice

| | **Our own** (recommended) | Astro Starlight | Fumadocs |
|---|---|---|---|
| Script per page | **1 KB** | 41 KB | 305 KB |
| First visit, all files | 58 KB | 67 KB | 451 KB |
| Build, two pages | 6 s | 11 s | 30 s |
| Runs fully on Bun | yes | yes | not with type hovers |
| Packages installed | 221 | 612 | 503 |
| React | renders every page | in parts of a page | everywhere |
| What we write ourselves | the frame, menus, search box, checks | the SEO extras, and any change to its look | the SEO extras |
| Who fixes it | us | a busy open-source team | a busy open-source team |

Measured on the same two pages; details and conditions are in the
[evidence](evidence/README.md#the-three-spikes). The others were left out on
survey facts: Nextra had no commit in 90 days, Vocs builds on a release
candidate, and Docusaurus's and Rspress's own sites send far more script (510 KB
and 1,618 KB for a page).

### Recommendation: our own, on Bun, React, MDX, Shiki and Pagefind

**Why:**

- It is the only one with nothing to be locked into. What is left is five
  separate libraries, and each can be replaced alone.
- Pages are light, which is good on a slow phone and for search ranking.
- It can do what the issue asks with no framework to work around: dates from
  git, structured data, our checks.
- It runs on Bun, like everything here, and shows what Bun can do.
- The first spike was 275 lines and passed every SEO item we measure.

**What it costs:** about 1,500 lines with tests, and their upkeep. The parts a
framework gives for free are ours to get right: keyboard use, the phone menu,
the search box. MDX's compiler is quiet (last release August 2025), though very
widely used.

**What leaving would cost:** a few days. The same MDX pages built in Starlight
after adding [four small files](evidence/starlight/) and two `import` lines, and in
Fumadocs after [two files](evidence/fumadocs/) and a few template edits. The few
days are an estimate. The design would be redone as a theme, and the SEO
extras rewritten.

### The parts

| Part | Tool | When it runs |
|---|---|---|
| Pages | `@mdx-js/mdx`, `remark-gfm`, React 19's `renderToStaticMarkup` | build |
| Code colours | Shiki | build |
| Types on hover | `twoslash`, drawn through Shiki | build, marked blocks only |
| Diagrams | Mermaid text drawn by `pele`, once wide and once for a phone | build |
| Search | Pagefind | build; the browser loads it when search opens |
| Tabs, copy, theme, search box | about 60 lines of plain script | browser |
| A truly interactive part, if one is ever needed | React, loaded by that page only (65 KB) | browser |

**No live code playground.** The ones on offer run Node.js, not Bun, and one is a
service. Instead each example is complete, can be copied, and links to its file
on GitHub.

**bun-ui's kit is not reused in the pages.** It is built for apps that run in the
browser. We take its habits: colours as tokens, and a test for their contrast.

## 4. Where it can be hosted

The same `dist/` folder goes to any of these.

| | GitHub Pages | **Cloudflare** (recommended) | A server of your own |
|---|---|---|---|
| A page | yes | yes | yes |
| A missing page | `404.html`, status 404 | `404.html`, status 404 (one setting) | `404.html`, status 404 (one setting) |
| A moved page | **no real 301.** A small page sends the reader on | real 301, from the `_redirects` file | real 301, from the generated list |
| `/security/rate-limits` without the last `/` | 301 to the address with it | 307 to the address with it | depends on the server |
| HTTPS | free | free | yours to set up |
| Price | free for public repositories; about 100 GB a month | free for static files | the server |
| Upload | push a branch | `wrangler deploy` | `rsync` |

**How a moved page works without any host.** One file, `redirects.json`, lists old
and new addresses. For each, the build writes a page at the old address that
sends the reader on at once and names the new address as the real one. Google
[treats that as a permanent move](https://developers.google.com/search/docs/crawling-indexing/301-redirects).
From the same list the build also writes `_redirects`, which Cloudflare and some
other hosts read and every other server ignores. `deploy/` has a 20-line
`Bun.serve` and an nginx example that read the list too.

**Why Cloudflare:** the issue asks for a real 301, and `kingsleyweb.net` already
has its DNS there. Cloudflare now points new static sites to "Workers static
assets" rather than Pages. It serves the same folder, and we run no Worker code.

**Addresses end in `/`.** Each page is a folder with an `index.html`, which every
web server understands with no setting. `/security/rate-limits` still works.

## 5. Content

### Site map

Every package has the same seven parts. Addresses are short and permanent. They
have no version and no number, so a page can move in the menu without moving.

```text
/                              What bunnery is, and a chooser by problem
/start/                        Which package do I need?
/words/                        Every term, in one sentence each
/<package>/                    What is it? When do I need it, and when not?
/<package>/quick-start/        Nothing to a working result in five minutes
/<package>/<idea>/             One page per idea
/<package>/how-to/<task>/      Short recipes
/<package>/mistakes/           Error messages and common mistakes
/<package>/reference/<topic>/  Every option
```

`reference`, `how-to`, `mistakes` and `quick-start` are reserved names.

| Section | Package | Ideas (one page each) | Pages, about |
|---|---|---|---|
| `/security/` | bun-security | see below | 48 |
| `/common/` | bun-common | routing, middleware, requests, responses, errors, validation, uploads, websockets, live-updates, behind-a-proxy, rate-limits, logging, api-docs | 35 |
| `/auth/` | bun-auth | sessions, protecting-routes, roles, passwords, database, typed-client | 15 |
| `/jobs/` | bun-jobs | queues, workers, schedules, retries, flows, runner, storage, events, management, scaling | 45 |
| `/nest/` | bun-nest | adapter, uploads, websockets, validation, jobs, cache, security, auth, api-docs | 30 |
| `/cache/` | bun-cache | get-and-set, expiry, stampedes, tags, storage, http-caching, tiers, encryption | 30 |
| `/client/` | bun-client | route-map, errors, validation, react, live-updates, graphql | 20 |
| `/ui/` | bun-ui | jobs, security, docs, embedding, themes | 15 |
| `/sql/` | bun-sql | dialects, schemas, sync | 8 |
| `/contract/` | bun-contract | contracts, guards | 5 |

About 250 pages. A 300-page build was measured at 46 seconds.

**bun-security's ideas:** `behind-a-proxy`, `allow-and-deny`, `rate-limits`,
`bans`, `request-rules`, `sign-in`, `challenges`, `api-keys`, `crawlers`,
`dry-run`, `shared-state`, `control-plane`.

**Its recipes** are named after searches: "Block a country", "Stop password
guessing", "Let Googlebot through", "Protect a webhook", "Limit by API key",
"Ban an address from code".

### The page template

```text
Title        What someone would type into a search engine
Opening      One paragraph: the problem, then what you will have
Everyday     One comparison ("a ticket machine")        idea pages
When         When you need it, and when you do not      package and idea pages
Steps/code   One complete file, then what you should see
Explained    The three or four lines that matter
Go live      What to change for a real server           quick starts
Not working  The exact message, then the fix            quick starts
Next         One link, sometimes two
```

### The bun-security course

One small app, `my-app`, grows through nine steps at `/security/course/<step>/`.
Each starts from the files the last one ended with, adds one thing, and ends with
something to see. The app's files for every step are in `examples/docs`, so a
reader can start at any step.

| | Step (address) | You add | You see | Based on |
|---|---|---|---|---|
| 1 | `protect-one-route` | a login limit | the fourth attempt refused | `05-limits` |
| 2 | `who-is-calling` | `trustProxy` | two visitors behind one proxy counted apart, and a faked address ignored | `03-identity` |
| 3 | `allow-and-deny` | `lists` | one address blocked, another always let in | `04-lists-and-bans` |
| 4 | `rate-limits` | a limit per account | one account refused while others carry on | `05-limits` |
| 5 | `bans` | `countedRules` | ten wrong passwords earn an hour's ban | `04-lists-and-bans`, `05-limits` |
| 6 | `try-it-safely` | dry run and `explain()` | what a rule would have done, and why | `16-dry-run` |
| 7 | `simulate-an-attack` | a test with `runAttack` | 1,000 stolen passwords tried, and the attempt where it stopped | `17-testing` |
| 8 | `control-plane` | the control plane and the security UI | the attack on a dashboard, with screenshots | `20-control`, `playground/security.ts` |
| 9 | `approvals` | step-up and two-person approval | a change that waits for a second person | `20-control`, `playground/step-up.e2e.test.ts` |

### The writing guide

It starts from [Bun's voice guidelines](https://github.com/oven-sh/bun/blob/main/docs/project/contributing.mdx),
and goes into `site/WRITING.md`:

1. Write for someone who knows a little JavaScript and nothing about servers.
2. One point in a sentence. Present tense. "You" do things, and the package does
   things.
3. Explain a new word where it first appears, in the same sentence, and add it to
   `/words/`.
4. Leave out "easy", "simple", "just" and "obviously".
5. Show a whole file with its imports, never a piece that cannot run.
6. After a command, show what it prints.
7. Name the trap before the reader meets it. (bun-security trusts your own
   computer, so a beginner's first limit seems not to work.)
8. Link text names the page it opens.
9. Keep code lines under 60 characters, so they fit a narrow column. Phones may
   still scroll.
10. Titles say what the reader wants ("Limit login attempts in Bun"), not what the
    feature is called.
11. No plan names, issue numbers or customers.

**The standard for every page is
[`sample/security/quick-start.mdx`](sample/security/quick-start.mdx).** It was
followed step by step in an empty folder with the published packages, and it
prints what it says. [`rate-limits.mdx`](sample/security/rate-limits.mdx) is an
idea page with a diagram, tabs and type hovers.

## 6. Code that cannot go stale

`examples/` holds good programs, but they are written as tests (`check(…)`,
`step(…)`) and would confuse a beginner. So there are two sources:

- **`examples/docs/<package>/<page>/`** (new): the files a reader copies, exactly
  as shown. They join `scripts/typecheck.ts`, so a package change that breaks a
  page fails in the same PR.
- **The existing programs**, quoted by region for recipes
  (`from="examples/security/…#region"`), with a link to the whole program.

A code block names its file, and the code is also in the page:

````md
```ts title="server.ts" from="examples/docs/security/quick-start/server.ts"
````

| Check | What fails |
|---|---|
| **Same text** (`bun run snippets`, and `--write` to update) | a block that differs from its file. This is the excerpt rule bun-jobs already has in `docsCheck.ts` |
| **Types** | a `ts` block with no `from` is compiled on its own, as `docsCheck.ts` does. A `twoslash` block that fails to compile stops the build |
| **It runs** (`bun run pages`) | each `bun <file>` command must print its "You should see" block. [The prototype](evidence/run-page.ts) passes the quick start, and fails when the page claims a fourth login passes. It swaps port 3000 for a free one |
| **Nothing untested** | a `ts` block that is neither `from` nor compiled |

`docsCheck.ts` moves to a shared place, so bun-jobs and the site use one copy.

**When they run:** types on every PR (they are part of `scripts/typecheck.ts`). The
rest on a PR that touches `site/` or `examples/docs/`, and once per merge window.

**As built in D2 (2026-12-05).** [`site/README.md`](../../../site/README.md) says
how to add a guide and the rules each check holds a page to. What differs from
the table above, or was decided while building:

- **One shared `docsCheck`**: `scripts/docsCheck.ts` (code blocks with their
  attributes, quotes of a file or a `#region`, excerpts, snippet compiling,
  anchors and links). bun-jobs' `__tests__/provider/docsCheck.ts` now binds it
  to its package, and the site's `src/snippets.ts` to the pages.
- **Same text** is in `bun run test` too, over every page. A `from` names a file
  under `examples/` (whole, or `#region`), or a page in `site/content/`: the home
  page repeats the quick start's last command and result, and that page runs
  them.
- **Nothing untested** also fails a `js` block with no `from`, and a file in
  `examples/docs/<section>/<page>/` that no page shows.
- **It runs** follows the reader through every block in order: files are
  written when the reader reaches them, every `Terminal` line runs (`cd`
  included), and each tab of a `<Tabs>` is a path of its own. `bun add
  @bunnery/…` runs as written: a registry on 127.0.0.1 answers our packages
  with this checkout's, packed by `bun pm pack --ignore-scripts`, and passes the
  rest to npm. Each run has its own home folder, so the machine's `~/.npmrc`
  (which names a registry for our scope) and its install cache never reach it.
  The quick start takes about 7 seconds. The negative controls: a page that
  claims a fourth login passes fails, and so does a line planted in
  bun-security's own source.

## 7. Reference pages and the READMEs

**While the site grows, a README section is the one source.** A list in the site
maps each README heading to an address:

```ts
{ url: "/security/reference/lists/", from: "packages/security/README.md#lists" }
```

The build reads that section, fixes its links and renders it in the site's
design. A heading that disappears fails the build, and so does a README section
that has no address. Nothing is copied, so nothing can drift.

**When a package's section is complete, its README becomes short:** what it is, the
quick start, and a link. The reference text moves to `site/` as Markdown in the
same PR. These files read READMEs today, and move with the text they read:

| Reads | Where |
|---|---|
| the management API tables | `packages/jobs/__tests__/api/readme-tables.test.ts` |
| the "Compute providers" section and `docs/providers/` (5 pages that ship on npm, and stay there) | `packages/jobs/__tests__/provider/docs.test.ts` |
| the scaling recipes | `examples/jobs/11-management-api/scaler-recipes.ts` |
| "Known differences" | `examples/nest/02-http-adapter/express-parity.ts` |
| "What each element needs", and the deep links, of `guides/jobs.md` | `examples/ui/jobs/04-screens/permissions.ts`, `deep-links.ts` |
| "What each element needs" of `guides/security.md` | `examples/ui/security/01-screens/permissions.ts` |

bun-security, bun-common, bun-cache, bun-client, bun-auth, bun-sql and
bun-contract have no such reader, so they can go first.

**Type hovers show our code comments.** In bun-security about 480 comment lines name
plan sections ("layers.md L9"). Editors already show
them to users. They are cleaned up package by package, as each section is written.

## 8. Search engines

| The issue asks for | How | Checked on every build |
|---|---|---|
| Real HTML | React renders at build time | each page's text and code are found in its HTML, including hidden tabs |
| Titles and descriptions | required in each page's heading block | missing, repeated, or too long (title 60 characters, description 160); exactly one `h1`; headings in order |
| Short, permanent addresses | the file's place is its address | an address in the last release must still exist, or be in `redirects.json` |
| Moved pages | [§4](#4-where-it-can-be-hosted) | every redirect ends at a real page, in one step |
| Real 404 | `404.html`, marked `noindex` | a missing address answers 404 from the test server, and again after a deploy |
| One address per page | a canonical link to the page itself | present and equal to the page's address |
| Older versions | one live version, and each page says which version it describes. If an older one must stay, its built files go to `/v3/…` with canonical links to today's pages | canonical links on `/v3/` point outside it |
| Sitemap with true dates | the newest git date of the page **and the code it quotes** | every page is in it, and nothing else. A shallow clone is refused, because its dates are wrong |
| `robots.txt` | generated, names the sitemap | present |
| Test copies are not indexed | the build is `noindex` unless given `--production` | a production build with a `noindex` page fails, apart from `404.html` |
| Structured data | `TechArticle` and `BreadcrumbList` on each page | parses, and has its required fields |
| Link previews | Open Graph and Twitter tags, with one image per package | the image exists and is 1200 by 630 |
| Links | menus and "Next" are plain links | every page can be reached from `/`; no broken link or `#heading` |
| Speed | measured in Chrome at phone size | script at most 10 KB, layout shift under 0.1, no sideways scroll |
| Images | WebP, with sizes and alt text | an image without either fails |

Two notes:

- Google's [article page](https://developers.google.com/search/docs/appearance/structured-data/article)
  names `Article`, `NewsArticle` and `BlogPosting`, not `TechArticle`. Pages say
  both (`["TechArticle", "Article"]`), and the first real page goes through the
  Rich Results Test by hand.
- Every page also has a Markdown copy at `…/rate-limits.md`, and `llms.txt` lists
  them, as Bun's docs do. They cost nothing, work on any host, and stay out of
  the sitemap.

**Links to the site:** npm's `homepage`, the first lines of each README, and the
GitHub repository's website field (empty today).

## 9. Design

The spike already uses this direction:
[wide](evidence/screens/wide.webp), [phone](evidence/screens/phone.webp),
[dark](evidence/screens/dark.webp).

**As built in D1, after a redesign (2026-12-05).** The first D1 look (a custard
ground, a stamped bun per package, Dela Gothic headings) read as dated, and was
replaced before anything merged. What was built instead:

- **Colour as surfaces.** Citron `#D4F04C`, the family yellow pulled toward green,
  the colour of a check that passed. It fills the home page's hero, the footer and
  the "You should see" mark, and is never a link colour. Links are the text colour
  with a 2px underline at 35% that goes solid on hover. Ink `#16162E` on white.
  Dark is its own palette, a deep indigo (`#14133B`), where the bands turn indigo
  with citron lettering. Every token is one `light-dark()` pair, and a test checks
  each text pair's contrast in both themes (`__tests__/colours.test.ts`).
- **Type.** Atkinson Hyperlegible Next alone, at its heaviest (800) and tightly
  tracked for headings: the home page's question at up to 6rem. The fallback
  fonts are metric-matched, so nothing moves when Atkinson arrives.
- **The command and its result** sit on one always-dark surface. The `$` is drawn
  by CSS, so copying takes only the command; the result hangs under a hairline, a
  little dimmer, with a citron check.
- **Without JavaScript**, the menus are `<details>` (always open on a wide screen)
  and search is a form that goes to `/search/`, a page that lists every guide.
  Pagefind loads only when the search field gets the focus.

The rest below still holds, except where it names the old colours.

**The one memorable thing is the result.** Below a command hangs its result:
"You should see". A beginner always knows whether it worked. Everything else is
quiet.

- **Colour.** The fillings of a steamed bun, on plain white. Steam `#F1F3F2`,
  black sesame `#28222C` (text), red bean `#8A1C3F` (links), pandan `#1F5F3A` on
  `#E2F1E4` (results). Dark has its own set on `#221D27`. Every text pair is 6:1 or
  better. A cream-and-brown bakery was the first idea, and was dropped because it
  is what everyone would do.
- **Type.** Atkinson Hyperlegible Next, drawn by the Braille Institute to be easy to
  read, and its Mono for code, where `0` and `O`, `1` and `l` look different. That
  matters when copying code. Two files, 50 KB, served by us.
- **Layout.** Left-aligned, text at most 46rem wide, menu on the left, page contents
  on the right. One column on a phone.
- **Home page.** No slogan. It opens with the question "What do you want your server
  to do?" and plain answers, each a link: "Refuse bots and password guessing", "Run
  a job every night", "Remember slow results".

```text
bunnery                                    [ Search ] [ Dark ]
-------------------------------------------------------------
bun-security     Limit login attempts in Bun    On this page
  Quick start    Someone who wants to break…    1. Make a project
  Rate limits    +---------------------------+  2. Write the server
  Bans           | bun try.ts          Copy  |
                 |===========================|
                 | You should see            |
                 | Attempt 4: 429 Too Many…  |
                 +---------------------------+
```

**The UI standard applies to all of it:**

- Phone, tablet and desktop widths. Tables become cards on a phone.
- The phone menu starts closed. The search box has a label, a placeholder, and
  loading, empty and error states.
- Tabs work with the arrow keys, and all their text shows with scripts off.
- Moving between pages fades, through the browser's own page transitions. The
  search box fades in and out. With reduced motion set, both are instant.
- Type hovers also open by keyboard and by touch.

Known faults of the spike to fix: the menu starts open on a phone, tables stay
tables, hovers need a mouse, and the search box has no loading or error state.

## 10. Where it lives, and releasing it

```text
site/                 its own package.json and bun.lock, private, not a workspace
  content/            the MDX pages
  src/                the build, the components, the styles
  scripts/            snippets, pages, audit
  __tests__/
  deploy/             cloudflare/, nginx/, serve.ts
  redirects.json
  WRITING.md
examples/docs/        the files the pages show
```

It has the shape of `benchmarks/` and `playground/`: outside `workspaces`, so
publishing never sees it, no package gains a dependency, and no package's gate
changes. `site/tsconfig.json` and `examples/docs/tsconfig.json` join
`scripts/typecheck.ts`. It is called `site/` because `docs/` already holds plans.

**Its gate:** `bun install --frozen-lockfile`, then `bun run lint`,
`format:check`, `test`, `snippets`, `pages`, `build` and `audit`.

**Deploying.** The repository has no CI, and releases run from a terminal. So the
site does too: `bun site/scripts/deploy.ts --to cloudflare` (or `github`, or a
server) builds with `--production`, audits, uploads, and then checks a few live
addresses. It becomes a step in `docs/releasing.md`, after publishing. Fixes to a
page can go out between releases.

**What only the user can do:**

| | When |
|---|---|
| Sign in to Cloudflare once (`wrangler login`), and allow `bunnery.kingsleyweb.net` to point at the site | before going live |
| Add the site to Google Search Console and Bing Webmaster Tools, with one DNS record | the day it goes live |
| Set the repository's website field on GitHub | the day it goes live |
| Approve each release of the site, as with npm | each time |

## 11. Stages

Sizes are rough. A page is 60 to 150 lines of MDX.

**Stage 1: the site, with bun-security**

| PR | What | Size |
|---|---|---|
| D1 | `site/`: the build, design, menus, search, SEO tags and the audit, with the two sample pages | large: about 1,500 lines |
| D2 | `examples/docs`, the same-text, types and run checks, one shared `docsCheck`. Built ([§6](#6-code-that-cannot-go-stale)) | medium: 500 |
| D3 | Home, "Which package do I need?", `/words/`, and bun-security's landing, quick start and ideas | 17 pages |
| D4 | The bun-security course, its app at every step, and screenshots | 9 pages, large |
| D5 | bun-security's recipes, mistakes, and reference from the README | 25 pages, 10 of them generated |
| D6 | Deploy scripts, `redirects.json`, the release step, links from npm and the README | small: 300 |

**D6 notes (built 2026-12-08, the user's decisions of that day).** D6 is built
but not live: the site goes live once, at `bunnery.kingsleyweb.net`, with the
4.0.0 rename ([rename plan](../rename-bunnery/README.md)). Nothing was uploaded,
no login was made and no DNS changed.
- `site/scripts/deploy.ts --to cloudflare|github|server [--dry-run]`;
  `site/deploy/cloudflare/wrangler.jsonc` (Workers static assets, no Worker
  code, `404-page`, `auto-trailing-slash`); `site/deploy/serve.ts`;
  `site/deploy/nginx/` (an untested sketch, with `map.ts` turning `_redirects`
  into an nginx map). The step is in `docs/releasing.md`, marked as waiting.
- `wrangler` is an exact devDependency of `site/` (the user's approval). It
  works with its two install scripts blocked (`esbuild`, `workerd`), and
  `wrangler deploy --dry-run` works without a login.
- `redirects.json` already gave both the pages that send the reader on and
  `_redirects` (D1); nothing changed there.
- The address stays in one place, `SITE.url` (`site/src/sections.ts`), which
  the rename's R2 changes once. The Cloudflare config names no address.
- **Waiting for the rename:** the links from npm (each package's `homepage`)
  and from the root README, because the address changes then. The live checks
  run on the first real deploy.
- **After the rename (2026-12-08, 4.0.0 published, #976):** the address is
  final. The links from npm and the READMEs are prepared to land the day the
  site goes live, so they never point at an address that does not answer.
  `deploy.ts` now records the pages it put live in `published.json` (empty
  until the first deploy, so the "live once" check had nothing to guard);
  `docs/releasing.md` says to commit it. `--to cloudflare --dist <folder>` now
  passes the folder to wrangler (`--assets`): it counted that folder but
  uploaded `site/dist`, and its dry-run test passed only where a build had
  left a `site/dist`. The first real upload (to the workers.dev address, before
  the domain was attached) crashed in the live checks on `ENOTFOUND`; a request
  with no answer is now a failed check naming the address and the code. And
  Cloudflare answered `/start` with a 307, which the check accepted: the build
  now writes a 301 rule for every page's address without its `/` into
  `_redirects` (which Cloudflare applies before its own trailing-slash
  handling), the check takes only 301 or 308, and the audit refuses more than
  Cloudflare's 2,000 rules. Left for the user: `wrangler login`,
  the deploy, attaching the address in Cloudflare, Search Console and Bing, and
  the repository's website field.

Then it goes live. Someone who has never used bun-security follows the quick start
alone, and we fix where they stop.

**Stage 2:** bun-common (D7), bun-auth (D8), bun-jobs (D9). 95 pages, about a third
generated from READMEs.

**Stage 3:** bun-nest, bun-cache, bun-client, bun-ui, bun-sql and bun-contract, in
three PRs (D10 to D12). 108 pages.

**Extended guides (batch 5):** a page for every use case of every package,
in [`guides-extended.md`](guides-extended.md).

**Stage 4:** short READMEs, package by package, as each section is finished
([§7](#7-reference-pages-and-the-readmes)). Small, except bun-jobs and bun-ui, whose
checks move with the text.

## 12. Decisions

The user's, 2026-12-05:

1. **Our own site** on Bun, React and MDX ([§3](#3-the-tool)).
2. **Hosted on Cloudflare first** ([§4](#4-where-it-can-be-hosted)). The files stay
   the same for any host.

Still to ask, before stage 4: may each README become short once its package's
section is live? *Recommended: yes*, an introduction, the quick start and a link.

## 13. What is unproven

- The 1,500 lines, and every size in §11, are estimates from a 275-line spike.
- Rendering whole README sections (bun-jobs has 8,985 lines) inside the site.
- Type hovers by touch and with a screen reader.
- Preview images. The mechanism (a Chrome screenshot of a card) was used for this
  plan's screenshots, but no card was made.
- Google's Rich Results Test on our structured data.
- A real deploy. Nothing was uploaded anywhere, and Cloudflare's and nginx's
  behaviour is from their documentation. GitHub Pages' slash and 404 behaviour was
  seen on another site.
- Real speed on phones. Chrome on this machine only.
- Nobody new to bun-security has read the sample page yet.
