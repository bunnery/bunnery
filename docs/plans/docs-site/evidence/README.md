# Evidence: the documentation site

Gathered 2026-12-05 on Bun 1.4.5-canary.1+862278db7, Node 24.22.1, Chrome 158,
linux-x64, 16 cores. Sizes are gzip. The machine was busy (load 18 to 42), so
build times are only good for comparing tools with each other.

## What is here

| File | What it is |
|---|---|
| [`own/`](own/) | Spike 1: our own site on Bun, React, MDX, Shiki and Pagefind. 275 lines in all |
| [`starlight/`](starlight/) | Spike 2: what it took to build the same two MDX pages with Astro Starlight |
| [`fumadocs/`](fumadocs/) | Spike 3: what it took with Fumadocs (Next.js static export). The rest is its `+next+fuma-docs-mdx+static` template |
| [`audit.ts`](audit.ts) | Serves a built site from a plain `Bun.serve`, opens pages in Chrome, and reports weight, script, SEO tags and whether the text is in the HTML |
| [`drive.ts`](drive.ts) | Uses the first spike in Chrome: tabs, search, layout shift, sideways scroll |
| [`run-page.ts`](run-page.ts) | Prototype of the gate's check: follows a page as a reader would and compares the output |
| [`screens/`](screens/) | The first spike: [wide](screens/wide.webp), [phone](screens/phone.webp), [dark](screens/dark.webp) |
| [`../sample/`](../sample/) | The two pages all three spikes built |
| [`guides-extended/`](guides-extended/) | The inventories behind [`../guides-extended.md`](../guides-extended.md): each package's exports, pages, uncovered examples and use cases, and a full row per proposed page (2026-12-26) |

To run the first spike again, copy this plan's folder somewhere under
`_scratch/`, run `bun install --ignore-scripts` in `evidence/own`, copy the two
Atkinson `latin-wght-normal.woff2` files from `@fontsource-variable/*/files`
into `own/public/fonts/` as `next.woff2` and `mono.woff2`, then, in
`evidence/own`, `bun src/build.tsx`, and from `evidence/`:
`bun audit.ts own/dist /security/quick-start/ /security/rate-limits/`.
Type hovers need the build to start in `own/`.

## The three spikes

The same two pages, with the same tabs, diagram and type hovers.

| | Own (Bun + React + MDX) | Astro Starlight | Fumadocs (Next.js) |
|---|---|---|---|
| JavaScript a page loads | **0.9 KB**, plus 0.1 KB inline | 40.6 KB, plus 2 KB inline (its search box is most of it) | 305 KB, plus 7 to 10 KB inline |
| Whole page, first visit | 58 to 60 KB, 50 of it two fonts | 67 to 70 KB, no font | 451 KB, 47 of it a font |
| Requests | 5 | 11 | 33 |
| Build, busy machine | 5.6 to 6.3 s | 10.4 to 10.7 s | 29.5 s (one run, on Node) |
| Build, quieter machine | 2.0 s | 4.0 s | not measured |
| Runs on Bun | yes | yes (`bunx --bun astro build`) | builds without type hovers; with them it fails on Bun ([oven-sh/bun#39747](https://github.com/oven-sh/bun/issues/39747)), so it was measured on Node |
| Installed | 95 MB, 221 packages | 235 MB, 612 packages | 551 MB, 503 packages |
| Text in the HTML, no JavaScript | all | all | all but the two unselected tabs, by default |
| Canonical link | yes | yes | no, until written |
| Sitemap | yes, dated | yes, no dates | no, until written |
| `robots.txt` | yes | no, until written | no, until written |
| Structured data | yes | no, until written | no, until written |
| Open Graph image | tag yes, image a placeholder | no, until written | yes, generated; its address is `localhost:3000` until `metadataBase` is set |
| Missing page answers 404 | yes | yes | yes |
| `llms.txt` and Markdown copies | yes | no, until written | yes |

Everything in the first column is there because the spike wrote it. The other
two can have it too, with code of ours on top of theirs.

More on the first spike:

- **300 pages, 150 of them with type hovers: 46 s** and 636 MB (a copy of the
  two pages, 150 times; no cache). It was 125 s until the pages shared one
  TypeScript environment.
- Search works: "password attempts" finds the quick start. It loads 88 KB
  (measured in Chrome, uncompressed by the test server), only once the
  reader opens it.
- Layout shift in Chrome: 0.006 and 0.024 in two runs (good is under 0.1).
- No sideways page scroll at 390, 768 and 1440 px.
- A React component that runs in the browser adds **65 KB** to a page that
  uses one, and nothing to the others.
- A type error in a hover block fails the build.
- Hovers read the workspace's own source (`customConditions:
  ["@kingsleyweb/source"]`), with no `dts/` built: 11 hovers in 1.5 s.
- A moved page's stub (`<meta http-equiv="refresh" content="0">`) took Chrome
  to the new address.

Found on the way:

- **`beautiful-mermaid` adds a Google Fonts `@import` to every diagram**, a
  request to a third party. `pele` adds none, and lays a diagram out again for
  a phone.
- **Astro 7 changed the Markdown processor Starlight runs on** (remark to Sätteri), so a remark
  plugin stopped working until a package was added. Our content would have met
  that change on an upgrade.
- **`run-page.ts` passes the quick start** (both commands print what the page
  says) and fails when the page claims a fourth login passes.

## The quick start's facts

Run against the published 3.4.0 packages, in a new folder, by typing the
page's own steps:

- `bun init -y` and `bun add @kingsleyweb/bun-security` work in an empty folder.
- Five logins print `200 200 200 429 429`.
- **Without `internal: false`, all five pass**: the engine trusts requests from
  the same machine. Anyone trying bun-security on their own computer meets this
  first.
- The bun-common version needs `createSecurity<BunRequest>(…)`. Without the
  type it runs but does not type-check (`TS2345`). The check caught it in the
  first draft of the page.

## The survey

Versions, dates, licences and peers from the npm registry; commits from GitHub;
both on 2026-12-05.

### Frameworks

| | Version, date | Licence | Activity (90 days) | React 19 | Full static output | On Bun | Ties you to |
|---|---|---|---|---|---|---|---|
| [Fumadocs](https://www.npmjs.com/package/fumadocs-core) ([static](https://www.fumadocs.dev/docs/next/deploying/static)) | 16.19.11, 2026-12-04 | MIT | 100+ commits, 13 authors | yes, required | yes | measured above | React, Tailwind, and one of Next.js, React Router, TanStack Start, Waku or Astro |
| [Nextra](https://www.npmjs.com/package/nextra) ([static](https://nextra.site/docs/guide/static-exports)) | 4.6.1, 2025-12-04 | MIT | **no commits** | yes | yes | not tried | Next.js |
| [Docusaurus](https://www.npmjs.com/package/@docusaurus/core) ([deployment](https://docusaurus.io/docs/deployment)) | 3.10.2, 2026-07-10 | MIT | 100+ commits, 2 authors | yes | yes, always | its docs list Bun | its own plugins, theme and React app |
| [Rspress](https://www.npmjs.com/package/@rspress/core) ([static](https://rspress.rs/guide/basic/ssg)) | 2.1.6, 2026-12-02 | MIT | 100+ commits, 12 authors | ships its own | yes | its docs list Bun | Rsbuild, its own theme |
| [Vocs](https://www.npmjs.com/package/vocs) ([docs](https://vocs.dev/docs)) | 2.14.1, 2026-11-18 | MIT | 56 commits, 13 authors | 19.3 or later | not stated on its introduction page | not tried | Vite and Waku (a release candidate, 1.0.0-rc.5) |
| [Astro Starlight](https://www.npmjs.com/package/@astrojs/starlight) ([Bun](https://docs.astro.build/en/recipes/bun/)) | 0.43.2, 2026-11-26, on Astro 7.4.14 | MIT | 100+ commits, 26 authors | through `@astrojs/react` | yes, always | measured above; its docs warn of "rough edges" | Astro, for the page frame |

What their own sites ask a visitor to download as JavaScript (scripts and
preloads named in one page's HTML; each site adds its own extras, so this
compares sites, not tools alone): Starlight 6 KB before its search loads,
Vocs 216 KB, Docusaurus 510 KB, Fumadocs 568 KB, Nextra 736 KB, Rspress
1,618 KB.

### Pieces

| | Version, date | Licence | For us |
|---|---|---|---|
| [`@mdx-js/mdx`](https://www.npmjs.com/package/@mdx-js/mdx) | 3.1.1, 2025-08-29 | MIT | compiles MDX; 16 million downloads a week. Quiet: 2 commits in 90 days |
| [`Bun.markdown`](https://bun.com/docs/runtime/markdown) | built in | | Markdown only, no components, and marked unstable |
| [Shiki](https://www.npmjs.com/package/shiki) | 4.6.0, 2026-11-02 | MIT | highlights at build time: no script in the page |
| [`@shikijs/twoslash`](https://www.npmjs.com/package/@shikijs/twoslash) | 4.6.0, 2026-11-02 | MIT | types on hover, from the real compiler |
| [Pagefind](https://www.npmjs.com/package/pagefind) ([how it works](https://pagefind.app/docs/)) | 1.6.0, 2026-11-01 | MIT | search with no service: static files, loaded in pieces |
| [Orama](https://www.npmjs.com/package/@orama/orama) | 3.1.18, 2025-12-19 | Apache-2.0 | search with no service, but the browser downloads the whole index; no commits in 90 days |
| [`pele`](https://www.npmjs.com/package/pele) | 1.13.0, 2026-10-31 (registry's last change) | MIT | Mermaid text to SVG at build time; no dependencies |
| [`beautiful-mermaid`](https://www.npmjs.com/package/beautiful-mermaid) | 1.1.3, 2026-02-26 | MIT | same, but calls Google Fonts |
| [Mermaid](https://www.npmjs.com/package/mermaid) | 12.4.1, 2026-12-01 | MIT | draws in the browser |
| [Sandpack](https://www.npmjs.com/package/@codesandbox/sandpack-react) | 2.20.0, 2025-02-14 | Apache-2.0 | live code in the page; no push since 2025-04, and our server packages need Bun |
| [StackBlitz SDK](https://www.npmjs.com/package/@stackblitz/sdk) ([WebContainers](https://webcontainers.io/guides/introduction)) | 1.11.1, 2026-07-02 | MIT | runs Node.js in the browser, not Bun, and is a service |
| [Radix Tabs](https://www.npmjs.com/package/@radix-ui/react-tabs), [Base UI](https://www.npmjs.com/package/@base-ui/react), [React Aria](https://www.npmjs.com/package/react-aria-components) | 1.2.2, 1.9.0, 1.23.0 | MIT, MIT, Apache-2.0 | good, but tabs alone do not justify shipping React |
| [Satori](https://www.npmjs.com/package/satori), [Takumi](https://www.npmjs.com/package/@takumi-rs/core) | 0.64.3, 2.22.1 | MPL-2.0, MIT or Apache-2.0 | preview images; a Chrome screenshot of an HTML card needs neither |
| [Atkinson Hyperlegible Next](https://www.npmjs.com/package/@fontsource-variable/atkinson-hyperlegible-next) and [Mono](https://www.npmjs.com/package/@fontsource-variable/atkinson-hyperlegible-mono) | 5.3.0 | OFL-1.1 | the fonts, served by us |

### Hosts

- GitHub Pages: [limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits),
  [custom 404](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-custom-404-page-for-your-github-pages-site),
  [publishing from a branch](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).
  Measured on a site it serves (choosealicense.com): `/about` answers 301 to
  `/about/`, and a missing page answers 404.
- Cloudflare: [Pages](https://developers.cloudflare.com/pages/) says new static
  sites should start with [Workers static assets](https://developers.cloudflare.com/workers/static-assets/routing/static-site-generation/);
  [`_redirects`](https://developers.cloudflare.com/workers/static-assets/redirects/),
  [slashes](https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/),
  [price](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
  (requests for static files are free), [custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).
- Google: [redirects](https://developers.google.com/search/docs/crawling-indexing/301-redirects)
  (an instant `meta refresh` counts as permanent),
  [article data](https://developers.google.com/search/docs/appearance/structured-data/article).
- `kingsleyweb.net`'s name servers are Cloudflare's (`dig NS`), and
  `bun.kingsleyweb.net` has no record yet.
