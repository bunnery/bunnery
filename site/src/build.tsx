/** Makes the whole site in memory: every file of it, by its address. */
import { join } from "node:path";
import * as pagefind from "pagefind";
import { renderToStaticMarkup } from "react-dom/server";
import type { Build, Page } from "./layout";
import { Document, RELATED_ID, SEARCH, USED_WITH_ID } from "./layout";
import type { Rendered } from "./markdown";
import { plainMarkdown, renderMarkdown } from "./markdown";
import { agentsPages, checkTopPitfalls, SKILL_DIR } from "./agents";
import { llmsFiles, markdownAddress } from "./llms";
import { referencePages } from "./reference";
import { SITE, packageFolder, sections } from "./sections";

/** The site: what a server sends for each path, such as `security/index.html`. */
export type Files = Map<string, string | Uint8Array>;

const home = join(import.meta.dir, "..");
const repo = join(home, "..");

/** Pages that did not change since the last build in this process. */
const cache = new Map<string, Rendered>();

/** What a page must say about itself, between its `---` lines. */
interface Front {
  title: string;
  heading?: string;
  navTitle: string;
  description: string;
  /** Other pages to read, by address, listed under "Related guides" at its foot. */
  related?: string[];
}

/** The line that says what a page's outside service is, before the first block that needs it. */
const YOU_WILL_NEED = /^(?:> )?\*\*You will need\*\*/m;

/** The most pages a `related:` list may name. */
export const RELATED_LIMIT = 6;

/** The `---` keys a page may have. Any other is a typing mistake. */
const FRONT_KEYS = new Set([
  "title",
  "heading",
  "navTitle",
  "description",
  "related",
]);

function splitPage(file: string, raw: string): [Front, string] {
  const [, front, text] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw) ?? [];
  if (front === undefined)
    throw new Error(`${file}: it must start with a --- block`);
  const meta = Bun.YAML.parse(front) as Partial<Front>;
  for (const key of ["title", "navTitle", "description"] as const)
    if (!meta[key]) throw new Error(`${file}: its --- block has no ${key}`);
  for (const key of Object.keys(meta))
    if (!FRONT_KEYS.has(key))
      throw new Error(
        `${file}: its --- block has "${key}", which no page may have. It may have ${[...FRONT_KEYS].join(", ")}`,
      );
  const { related } = meta;
  if (related !== undefined) {
    if (
      !Array.isArray(related) ||
      related.length === 0 ||
      related.some(
        (url) => typeof url !== "string" || !/^\/(?:[a-z0-9-]+\/)+$/.test(url),
      )
    )
      throw new Error(
        `${file}: its related: must be a list of addresses on this site, such as /jobs/retries/`,
      );
    if (related.length > RELATED_LIMIT)
      throw new Error(
        `${file}: its related: names ${related.length} pages; ${RELATED_LIMIT} fit`,
      );
    const twice = related.find((url, index) => related.indexOf(url) !== index);
    if (twice) throw new Error(`${file}: its related: names ${twice} twice`);
  }
  // Blank lines in place of the block, so that an error names the file's own line.
  return [meta as Front, "\n".repeat(front.split("\n").length + 2) + text];
}

/** The day a file last changed, and the day it was first committed. */
export interface Changes {
  (file: string): string;
  /** The day the file was first committed, or today for one not committed yet. */
  first: (file: string) => string;
}

/**
 * The last day each file changed. A file that is not committed yet changed
 * today. `also` adds files outside the pages' own folders, such as a README.
 */
export async function changes(
  cwd = repo,
  also: string[] = [],
): Promise<Changes> {
  const git = async (...args: string[]) => {
    const run = Bun.spawn(["git", ...args], {
      cwd,
      stdout: "pipe",
      stderr: "ignore",
    });
    return (await new Response(run.stdout).text()).trimEnd();
  };
  if ((await git("rev-parse", "--is-shallow-repository")) === "true")
    throw new Error(
      "This is a shallow clone, so its dates are wrong. Run git fetch --unshallow",
    );
  const days = new Map<string, string>();
  /** The oldest commit seen last, as the log runs from the newest. */
  const firsts = new Map<string, string>();
  const paths = ["site/content", "examples/docs", ...also];
  let day = "";
  for (const line of (
    await git("log", "--format=//%cs", "--name-only", "--", ...paths)
  ).split("\n"))
    if (line.startsWith("//")) day = line.slice(2);
    else if (line) {
      if (!days.has(line)) days.set(line, day);
      firsts.set(line, day);
    }
  const today = new Date().toISOString().slice(0, 10);
  const dirty = (
    await git("status", "--porcelain", "-uall", "--", ...paths)
  ).split("\n");
  for (const line of dirty) days.set(line.slice(3), today);
  return Object.assign((file: string) => days.get(file) ?? today, {
    first: (file: string) => firsts.get(file) ?? today,
  });
}

async function readPages(
  content: string,
  planned: ReadonlySet<string>,
  files: Files,
) {
  const pages = new Map<string, Page>();
  const reference = await referencePages(content, repo);
  const agents = await agentsPages(sections, repo);
  const changed = await changes(repo, [
    ...reference.flatMap((page) => page.files),
    ...agents.flatMap((page) => page.files),
  ]);
  const names = await Array.fromAsync(new Bun.Glob("**/*.mdx").scan(content));
  for (const name of names.sort()) {
    const raw = await Bun.file(join(content, name)).text();
    const [front, text] = splitPage(name, raw);
    const url = `/${name.replace(/(?:^|\/)index\.mdx$|\.mdx$/, "")}/`.replace(
      "//",
      "/",
    );
    const section = sections.find(({ slug }) => url.startsWith(`/${slug}/`));
    // The home page and the site's own pages (`/start/`, `/words/`) sit at the
    // top, and a site page may have pages one level under it (`/start/new-app/`).
    const parts = url.split("/").filter(Boolean);
    const underSitePage =
      parts.length === 2 &&
      /^[a-z-]+$/.test(parts[1] ?? "") &&
      names.includes(`${parts[0]}.mdx`);
    if (!section && !/^\/(?:[a-z-]+\/)?$/.test(url) && !underSitePage)
      throw new Error(`${name}: no section in src/sections.ts has it`);
    let rendered = cache.get(raw);
    if (!rendered) {
      try {
        rendered = await renderMarkdown(text, planned);
      } catch (error) {
        throw new Error(
          `${name}: ${error instanceof Error ? error.message : String(error)}`,
          {
            cause: error,
          },
        );
      }
      cache.set(raw, rendered);
    }
    const source = `site/content/${name}`;
    // A block that needs an outside service tells the reader so first.
    const needs = text.search(/^```.*\sneeds="/m);
    if (needs >= 0 && !YOU_WILL_NEED.test(text.slice(0, needs)))
      throw new Error(
        `${name}: a block has needs=, and no "**You will need**" line comes before it to say what the reader needs`,
      );
    const quoted = [...text.matchAll(/^```.* from="([^"#]+)/gm)].map(
      ([, file]) => file,
    );
    pages.set(url, {
      ...front,
      ...rendered,
      url,
      section,
      source,
      published: changed.first(source),
      markdown: markdownAddress(url),
      modified: [
        source,
        // The files it shows, and the pages it shows a block of.
        ...quoted.filter((file) =>
          /^(?:examples\/docs|site\/content)\//.test(file),
        ),
      ]
        .map(changed)
        .sort()
        .at(-1)!,
    });
    files.set(
      markdownAddress(url).slice(1),
      `# ${front.heading ?? front.title}\n\n${plainMarkdown(text, SITE.url, planned).trim()}\n`,
    );
  }
  // Made from READMEs: plain Markdown, where `<` and `{` are only text.
  for (const { files: read, markdown, intro: _intro, ...page } of reference) {
    if (pages.has(page.url))
      throw new Error(
        `${page.url} is both a page in content/ and a reference page`,
      );
    let rendered = cache.get(markdown);
    if (!rendered) {
      rendered = await renderMarkdown(markdown, planned, "md");
      cache.set(markdown, rendered);
    }
    pages.set(page.url, {
      ...page,
      ...rendered,
      section: sections.find(({ slug }) => page.url.startsWith(`/${slug}/`)),
      markdown: markdownAddress(page.url),
      modified: read.map(changed).sort().at(-1)!,
    });
    files.set(
      markdownAddress(page.url).slice(1),
      `# ${page.title}\n\n${plainMarkdown(markdown, SITE.url, planned).trim()}\n`,
    );
  }
  // Made from the agent skill: plain Markdown, like the reference pages.
  for (const { files: read, markdown, ...page } of agents) {
    if (pages.has(page.url))
      throw new Error(
        `${page.url} is both a page in content/ and a package's AI agents page`,
      );
    let rendered = cache.get(markdown);
    if (!rendered) {
      rendered = await renderMarkdown(markdown, planned, "md");
      cache.set(markdown, rendered);
    }
    pages.set(page.url, {
      ...page,
      ...rendered,
      section: sections.find(({ slug }) => page.url.startsWith(`/${slug}/`)),
      markdown: markdownAddress(page.url),
      modified: read.map(changed).sort().at(-1)!,
    });
    files.set(
      markdownAddress(page.url).slice(1),
      `# ${page.title}\n\n${plainMarkdown(markdown, SITE.url, planned).trim()}\n`,
    );
  }
  // The general page's check list follows the skill's top pitfalls.
  const general = join(content, "ai-agents.mdx");
  if (await Bun.file(general).exists()) {
    const drift = checkTopPitfalls(
      await Bun.file(general).text(),
      await Bun.file(join(repo, SKILL_DIR, "SKILL.md")).text(),
    );
    if (drift.length > 0)
      throw new Error(`content/ai-agents.mdx: ${drift.join("; ")}`);
  }
  for (const url of planned)
    if (pages.has(url))
      throw new Error(`planned.json: ${url} is written now. Remove it`);
  // Each page's related guides, in its Markdown copy too, under its text.
  for (const page of pages.values()) {
    if (
      page.section &&
      page.url === `/${page.section.slug}/` &&
      page.headings.some(({ id }) => id === USED_WITH_ID)
    )
      throw new Error(
        `${page.source}: it has a "Used with other packages" heading of its own, and the build adds that list`,
      );
    if (!page.related) continue;
    const named = page.related.map((url) => {
      const other = pages.get(url);
      if (url === page.url)
        throw new Error(`${page.source}: its related: names the page itself`);
      if (!other)
        throw new Error(
          `${page.source}: its related: names ${url}, which is ${planned.has(url) ? "not written yet. Link it in the text, where planned.json makes it plain text" : "not a page"}`,
        );
      return other;
    });
    if (page.headings.some(({ id }) => id === RELATED_ID))
      throw new Error(
        `${page.source}: it has a "Related guides" heading of its own and a related: list. Keep the list`,
      );
    const copy = markdownAddress(page.url).slice(1);
    files.set(
      copy,
      `${files.get(copy) as string}\n## Related guides\n\n${named
        .map(
          (other) =>
            `- [${other.title}](${SITE.url}${other.url}): ${other.description}`,
        )
        .join("\n")}\n`,
    );
  }
  // A section without a page of its own gets a list of its pages.
  for (const section of sections) {
    const url = `/${section.slug}/`;
    const own = [...pages.values()].filter((page) => page.section === section);
    if (own.length === 0 || pages.has(url)) continue;
    pages.set(url, {
      url,
      title: `${section.package}: ${section.job.toLowerCase()}`,
      heading: section.package,
      navTitle: section.package,
      description: section.about,
      modified: own
        .map((page) => page.modified)
        .sort()
        .at(-1)!,
      section,
      html: "",
      headings: [],
    });
  }
  // Search, with every guide listed under it for a reader without JavaScript.
  pages.set(SEARCH, {
    url: SEARCH,
    title: "Search the bunnery guides",
    heading: "Search the guides",
    navTitle: "Search",
    description:
      "Search every bunnery guide by what you want your Bun server to do, such as rate limits, sign-in or background jobs, or pick one from the full list below.",
    modified: [...pages.values()]
      .map((page) => page.modified)
      .sort()
      .at(-1)!,
    html: "",
    headings: [],
  });
  return pages;
}

/** The style sheet and the scripts, with names that change when they do. */
async function buildAssets(files: Files) {
  const built = await Bun.build({
    entrypoints: ["page.ts", "search.ts", "site.css"].map((name) =>
      join(import.meta.dir, "browser", name),
    ),
    minify: true,
    naming: "[name]-[hash].[ext]",
    external: ["/fonts/*"],
  });
  const names: Record<string, string> = {};
  for (const output of built.outputs) {
    const file = output.path.replace(/^.*\//, "");
    files.set(`assets/${file}`, await output.text());
    names[file.split("-")[0]] = `/assets/${file}`;
  }
  return { css: names.site, js: names.page, search: names.search };
}

/** The search index. Pagefind also makes a whole search page, which we do not use. */
async function buildSearch(files: Files) {
  const { index, errors } = await pagefind.createIndex();
  if (!index) throw new Error(`Search: ${errors.join(", ")}`);
  for (const [path, content] of files)
    if (path.endsWith("/index.html") && typeof content === "string")
      await index.addHTMLFile({
        url: `/${path.slice(0, -"index.html".length)}`,
        content,
      });
  const made = await index.getFiles();
  for (const { path, content } of made.files)
    if (!/ui|modular|highlight|component/.test(path))
      files.set(`pagefind/${path}`, content);
  await index.deleteIndex();
}

/** A page at an old address, which sends the reader to the new one on any host. */
const moved = (to: string) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>This page has moved</title><link rel="canonical" href="${SITE.url}${to}"><meta http-equiv="refresh" content="0; url=${to}"><p>This page has moved to <a href="${to}">${SITE.url}${to}</a>.</p></html>`;

/** What a build reads, when it is not the site's own. */
export interface BuildOptions {
  /** Lets search engines list the pages. Off for every copy but the live one. */
  production?: boolean;
  /** The folder of pages. */
  content?: string;
  /** Old addresses and where their pages went. */
  redirects?: Record<string, string>;
}

/** Builds every file of the site. */
export async function buildSite(options: BuildOptions = {}): Promise<Files> {
  const json = async <T,>(name: string) =>
    (await Bun.file(join(home, name)).json()) as T;
  const files: Files = new Map();
  const planned = new Set(await json<string[]>("planned.json"));
  const redirects =
    options.redirects ?? (await json<Record<string, string>>("redirects.json"));
  const pages = await readPages(
    options.content ?? join(home, "content"),
    planned,
    files,
  );
  const versions = new Map<string, string>();
  const floors = new Set<string>();
  for (const section of sections) {
    const { version, engines } = (await Bun.file(
      join(repo, packageFolder(section), "package.json"),
    ).json()) as {
      version: string;
      engines?: { bun?: string };
    };
    versions.set(section.package, version.replace(/\.\d+$/, ""));
    floors.add(engines?.bun?.replace(/^>=\s*/, "") ?? "");
  }
  // Every guide says which Bun it needs, so every package must need the same.
  const [bun, ...others] = floors;
  if (!bun || others.length > 0)
    throw new Error(
      `The packages' engines.bun differ (${[...floors].join(", ")}); the guides name one Bun`,
    );
  const build: Build = {
    pages,
    assets: await buildAssets(files),
    production: options.production ?? false,
    version: (name) => versions.get(name)!,
    bun,
  };
  const html = (page?: Page) =>
    `<!doctype html>${renderToStaticMarkup(
      <Document
        page={page}
        build={build}
      />,
    )}`;
  for (const page of pages.values())
    files.set(`${page.url.slice(1)}index.html`, html(page));
  await buildSearch(files);
  files.set("404.html", html());
  const published = join(home, "public");
  for await (const name of new Bun.Glob("**/*").scan(published))
    files.set(name, await Bun.file(join(published, name)).bytes());

  const all = [...pages.values()].sort((a, b) => (a.url < b.url ? -1 : 1));
  files.set(
    "sitemap.xml",
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${all
      .map(
        ({ url, modified }) =>
          `<url><loc>${SITE.url}${url}</loc><lastmod>${modified}</lastmod></url>\n`,
      )
      .join("")}</urlset>\n`,
  );
  files.set(
    "robots.txt",
    `User-agent: *\nAllow: /\n\nSitemap: ${SITE.url}/sitemap.xml\n`,
  );
  for (const [name, text] of llmsFiles(pages, files)) files.set(name, text);
  const rules: string[] = [];
  for (const [from, to] of Object.entries(redirects)) {
    files.set(`${from.slice(1)}index.html`, moved(to));
    rules.push(`${from} ${to} 301`, `${from.slice(0, -1)} ${to} 301`);
  }
  // Each page's address without its last `/`, sent on for good. Cloudflare's
  // own trailing-slash redirect is a 307, a temporary one; its `_redirects`
  // rules run before it.
  for (const { url } of all)
    if (url !== "/") rules.push(`${url.slice(0, -1)} ${url} 301`);
  // Cloudflare and a few other hosts answer a real 301 from this file. The rest ignore it.
  files.set("_redirects", `${rules.join("\n")}\n`);
  return files;
}

/** Stops the search indexer, so that the process can end. */
export const closeSearch = () => pagefind.close();
