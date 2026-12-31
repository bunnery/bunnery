/** Reads a built site as a search engine and a reader would, and lists what is wrong. */
import { planCitations } from "../../scripts/docsCheck";
import type { Files } from "./build";
import { SITE, sections } from "./sections";
import type { PageRecord } from "./standards";
import { standardsProblems } from "./standards";

/** Script each page may load, in bytes after gzip. Search comes later, and is not counted. */
const SCRIPT_LIMIT = 2048;

/** What one HTML file says. */
interface Facts {
  title: string;
  meta: Map<string, string>;
  canonical?: string;
  /** Where a moved page sends its reader. */
  movedTo?: string;
  levels: number[];
  ids: Set<string>;
  hrefs: string[];
  /** Scripts, styles, fonts and pictures. */
  parts: string[];
  scripts: string[];
  inline: string;
  data: string;
  images: { src: string; alt: string | null; sized: boolean }[];
  text: string;
}

const NAMED: Record<string, string> = {
  quot: '"',
  lt: "<",
  gt: ">",
  amp: "&",
};

/**
 * Undoes HTML's character references, in one pass: `&#x26;lt;` is the text
 * `&lt;`, not `<`, as a page showing an escaped answer has it.
 */
export const decode = (text: string) =>
  text.replace(
    /&(?:#x([\da-f]+)|#(\d+)|(quot|lt|gt|amp));/gi,
    (all, hex?: string, dec?: string, name?: string) => {
      if (hex !== undefined)
        return String.fromCodePoint(Number.parseInt(hex, 16));
      if (dec !== undefined) return String.fromCodePoint(Number(dec));
      return NAMED[name!.toLowerCase()] ?? all;
    },
  );
/** Only the letters and digits, so that Markdown and HTML can be compared. */
const words = (text: string) =>
  ` ${text.replace(/[^\p{L}\p{N}]+/gu, " ").trim()}`;

/**
 * Remembers what `compute` said about each text, for the audit running now
 * and the two before it. An audit of a whole site spends most of its time
 * reading each page, and the next audit of the same build with a file or two
 * changed (as each of the tests does) reads only what changed. Two earlier
 * audits, not one, so that an audit of a copy with every page changed does
 * not make the next audit of the build itself read everything again. It
 * holds no more than three audits' worth: {@link nextAudit} lets go of what
 * none of the last two audits read.
 */
class RecentAudits<T> {
  /** What each audit read, the running one first. */
  #audits: Map<string, T>[] = [new Map<string, T>()];

  /**
   * @param compute What the text says; called once per text no recent audit
   * read, and its answer is shared, so the caller must not change it.
   */
  constructor(private readonly compute: (text: string) => T) {}

  /** What `text` says, read again only if no recent audit read it. */
  of(text: string): T {
    const now = this.#audits[0];
    let value = now.get(text);
    if (value === undefined) {
      for (const earlier of this.#audits) {
        value = earlier.get(text);
        if (value !== undefined) break;
      }
      value ??= this.compute(text);
      now.set(text, value);
    }
    return value;
  }

  /** Starts an audit: what none of the last two read is let go. */
  nextAudit(): void {
    if (this.#audits[0].size === 0) return;
    this.#audits = [new Map<string, T>(), ...this.#audits.slice(0, 2)];
  }
}

/** Each HTML file's facts, for this audit and the two before it. */
const facts = new RecentAudits(read);
/** Each Markdown copy's and assistant file's plan citations, likewise. */
const citations = new RecentAudits((text: string) => planCitations(text));

function read(html: string): Facts {
  const facts: Facts = {
    title: "",
    meta: new Map(),
    levels: [],
    ids: new Set(),
    hrefs: [],
    parts: [],
    scripts: [],
    inline: "",
    data: "",
    images: [],
    text: "",
  };
  let skip = false;
  new HTMLRewriter()
    .on("title", { text: ({ text }) => void (facts.title += text) })
    .on("meta", {
      element(tag) {
        const content = decode(tag.getAttribute("content") ?? "");
        facts.meta.set(
          tag.getAttribute("name") ?? tag.getAttribute("property") ?? "",
          content,
        );
        if (tag.getAttribute("http-equiv") === "refresh")
          facts.movedTo = content.split("url=")[1];
      },
    })
    .on("link", {
      element(tag) {
        const href = tag.getAttribute("href") ?? "";
        if (tag.getAttribute("rel") === "canonical") facts.canonical = href;
        else facts.parts.push(href);
      },
    })
    .on("script", {
      element(tag) {
        const src = tag.getAttribute("src");
        if (src) facts.scripts.push(src);
      },
    })
    .on("script:not([type])", {
      text: ({ text }) => void (facts.inline += text),
    })
    .on('script[type="application/ld+json"]', {
      text: ({ text }) => void (facts.data += text),
    })
    .on("[id]", {
      element: (tag) => void facts.ids.add(tag.getAttribute("id")!),
    })
    .on("a[href]", {
      element: (tag) =>
        void facts.hrefs.push(decode(tag.getAttribute("href")!)),
    })
    .on("img", {
      element(tag) {
        const src = tag.getAttribute("src") ?? "";
        facts.parts.push(src);
        const alt = tag.getAttribute("alt");
        facts.images.push({
          src,
          alt,
          sized: tag.hasAttribute("width") && tag.hasAttribute("height"),
        });
        // A picture's text is its description: the Markdown copy holds it too.
        if (alt) facts.text += ` ${alt} `;
      },
    })
    .on("h1, h2, h3, h4, h5, h6", {
      element: (tag) => void facts.levels.push(Number(tag.tagName[1])),
    })
    // A type's tip sits in the middle of the code it explains.
    .on(".tip", {
      element(tag) {
        skip = true;
        tag.onEndTag(() => void (skip = false));
      },
    })
    // A block starts and ends a word: a link followed by its paragraph reads as two.
    .on("p, li, td, th, div, pre, h1, h2, h3, h4", {
      element(tag) {
        facts.text += " ";
        tag.onEndTag(() => void (facts.text += " "));
      },
    })
    .on("body *", {
      text({ text }) {
        if (!skip) facts.text += text;
      },
    })
    .transform(html);
  facts.title = decode(facts.title);
  facts.text = words(decode(facts.text));
  return facts;
}

/** The most static rules Cloudflare allows in a `_redirects` file. */
export const REDIRECT_RULES_LIMIT = 2_000;

/** What the audit must know besides the files. */
export interface AuditOptions {
  /** Whether search engines may list the pages of this build. */
  production?: boolean;
  /** Addresses that were live once. Each must still lead somewhere. */
  published?: string[];
}

/** Every problem, as `page: what is wrong`. An empty list means the site may go out. */
export async function audit(
  files: Files,
  options: AuditOptions = {},
): Promise<string[]> {
  const problems: string[] = [];
  facts.nextAudit();
  citations.nextAudit();
  const text = (name: string) => {
    const content = files.get(name);
    return typeof content === "string" ? content : "";
  };
  const pages = new Map<string, Facts>();
  const moved = new Map<string, string>();
  for (const name of files.keys()) {
    if (!name.endsWith("index.html")) continue;
    const url = `/${name.slice(0, -"index.html".length)}`;
    const page = facts.of(text(name));
    if (page.movedTo === undefined) pages.set(url, page);
    else moved.set(url, page.movedTo);
  }
  const missing = facts.of(text("404.html"));

  /** What is wrong with a link, if anything. */
  const broken = (href: string, from: Facts): string | undefined => {
    if (/^(?:https:|mailto:)/.test(href) && !href.startsWith(`${SITE.url}/`))
      return;
    const [path, hash] = href.replace(SITE.url, "").split("#") as [
      string,
      string?,
    ];
    if (path && !path.startsWith("/"))
      return "is neither https nor an address on this site";
    if (path && !pages.has(path) && !files.has(path.slice(1)))
      return moved.has(path)
        ? "goes to a page that has moved"
        : "goes to no page";
    const target = path ? pages.get(path) : from;
    return hash && !target?.ids.has(hash)
      ? "names a heading that is not there"
      : undefined;
  };

  const titles = new Map<string, string>();
  const records: PageRecord[] = [];
  for (const [url, page] of [...pages, ["/404.html", missing] as const]) {
    const say = (problem: string) => problems.push(`${url}: ${problem}`);
    const live = page !== missing;
    const meta = (name: string) => page.meta.get(name) ?? "";

    for (const [what, value, limit] of [
      ["title", page.title, 60],
      ["description", meta("description"), 160],
    ] as const) {
      if (!value) say(`it has no ${what}`);
      if (value.length > limit)
        say(`its ${what} has ${value.length} letters; ${limit} fit`);
      const other = titles.get(value);
      if (value && other) say(`it has the same ${what} as ${other}`);
      titles.set(value, url);
    }
    if (page.levels.filter((level) => level === 1).length !== 1)
      say("it needs exactly one h1");
    const own = text(live ? `${url.slice(1)}index.html` : "404.html");
    const inside = facts.of(
      own.slice(own.indexOf("<main"), own.indexOf("</main>")),
    ).levels;
    if (inside.some((level, index) => level > (inside[index - 1] ?? 0) + 1))
      say("its headings skip a level");

    const hidden = meta("robots").includes("noindex");
    if (live && hidden && options.production)
      say("search engines may not list it (noindex)");
    if (!hidden && !(live && options.production))
      say("search engines may list it");

    for (const href of page.hrefs) {
      const problem = broken(href, page);
      if (problem) say(`its link to ${href} ${problem}`);
    }
    for (const part of [...page.parts, ...page.scripts])
      if (!files.has(part.slice(1)))
        say(`it loads ${part}, which this site does not have`);
    for (const { src, alt, sized } of page.images) {
      if (!alt) say(`the picture ${src} has no alt text`);
      if (!sized) say(`the picture ${src} has no width and height`);
      if (!/\.(?:webp|svg)$/.test(src))
        say(`the picture ${src} is not WebP or SVG`);
    }
    const script =
      page.inline + page.scripts.map((src) => text(src.slice(1))).join("");
    const weight = Bun.gzipSync(script).length;
    if (weight > SCRIPT_LIMIT)
      say(`its script weighs ${weight} bytes; the limit is ${SCRIPT_LIMIT}`);
    if (!live) continue;

    if (page.canonical !== SITE.url + url)
      say("its canonical link is not its own address");
    for (const name of [
      "og:title",
      "og:description",
      "og:image",
      "og:image:alt",
      "twitter:card",
    ])
      if (!meta(name)) say(`it has no ${name}`);
    if (meta("og:url") !== SITE.url + url)
      say("its og:url is not its own address");
    const card = files.get(meta("og:image").replace(`${SITE.url}/`, ""));
    if (!card || typeof card === "string")
      say("its preview picture does not exist. Run bun run cards");
    else {
      const { width, height } = await new Bun.Image(card).metadata();
      if (width !== 1200 || height !== 630)
        say("its preview picture is not 1200 by 630");
    }

    let data: { "@graph"?: Record<string, unknown>[] } = {};
    try {
      data = JSON.parse(page.data) as typeof data;
    } catch {
      say("its structured data cannot be read");
    }
    const fact = (type: string) =>
      data["@graph"]?.find((one) => [one["@type"]].flat().includes(type));
    const needed: Record<string, string[]> =
      url === "/"
        ? { WebSite: ["name", "url"] }
        : {
            BreadcrumbList: ["itemListElement"],
            ...(meta("og:type") === "article" && {
              TechArticle: [
                "headline",
                "description",
                "dateModified",
                "author",
                "image",
                "about",
                "isPartOf",
                "dependencies",
              ],
            }),
          };
    for (const [type, fields] of Object.entries(needed))
      for (const field of fields)
        if (!fact(type)?.[field])
          say(`its structured data has no ${type} with a ${field}`);
    const article = fact("TechArticle");
    if (
      article &&
      typeof article.datePublished === "string" &&
      typeof article.dateModified === "string" &&
      article.datePublished > article.dateModified
    )
      say("its structured data has it published after it changed");
    const crumbs = fact("BreadcrumbList")?.itemListElement as
      { name: string }[] | undefined;
    const copy = files.get(url === "/" ? "index.md" : `${url.slice(1, -1)}.md`);
    records.push({
      url,
      title: meta("og:title"),
      description: meta("description"),
      navTitle: crumbs?.length === 3 ? crumbs[2].name : undefined,
      copy: typeof copy === "string" ? copy : undefined,
    });

    // The Markdown copy holds everything the writer wrote. All of it must be in the HTML.
    let drawing = false;
    let code = false;
    for (const line of text(
      url === "/" ? "index.md" : `${url.slice(1, -1)}.md`,
    ).split("\n")) {
      if (line.startsWith("```")) {
        code = !code;
        drawing = code && line === "```mermaid";
        continue;
      }
      if (drawing) continue;
      // Code shows as written. Elsewhere a link shows its text only, and a
      // code span's backticks render as nothing, so "`Error`s" reads "Errors".
      const said = code
        ? line
        : line
            .replace(/\]\([^)]*\)/g, "")
            .replace(/^\s*\d+\. /, "")
            .replaceAll("`", "");
      if (!page.text.includes(words(said).trim()))
        say(`its HTML lacks the text: ${line}`);
    }
  }

  problems.push(...standardsProblems(records));

  const reached = new Set(["/"]);
  for (const url of reached)
    for (const href of pages.get(url)?.hrefs ?? []) {
      const path = href.replace(/#.*/, "");
      if (pages.has(path)) reached.add(path);
    }
  for (const url of pages.keys())
    if (!reached.has(url)) problems.push(`${url}: no link leads to it`);

  for (const [from, to] of moved) {
    if (!pages.has(to))
      problems.push(`${from}: it has moved to ${to}, which is not a page`);
  }
  for (const url of options.published ?? [])
    if (!pages.has(url) && !moved.has(url))
      problems.push(
        `${url}: it was live once. Add where it went to redirects.json`,
      );

  const listed = [
    ...text("sitemap.xml").matchAll(
      /<loc>([^<]+)<\/loc><lastmod>\d{4}-\d\d-\d\d</g,
    ),
  ]
    .map(([, loc]) => loc.replace(SITE.url, ""))
    .sort();
  if (listed.join() !== [...pages.keys()].sort().join())
    problems.push(
      "sitemap.xml: it does not list exactly the pages, each with its date",
    );
  if (!text("robots.txt").includes(`Sitemap: ${SITE.url}/sitemap.xml`))
    problems.push("robots.txt: it does not name the sitemap");
  // Cloudflare allows at most this many static rules in `_redirects`, and
  // each page adds one, for its address without the `/`.
  const rules = text("_redirects").split("\n").filter(Boolean).length;
  if (rules > REDIRECT_RULES_LIMIT)
    problems.push(
      `_redirects: it has ${rules} rules, more than the ${REDIRECT_RULES_LIMIT} Cloudflare allows`,
    );
  // Public text cites no plan: a reader has none of those documents. The
  // Markdown copies hold every word of every page, the reference pages'
  // README text included.
  for (const name of files.keys())
    if (name.endsWith(".md"))
      for (const line of citations.of(text(name)))
        problems.push(`${name}: it cites a plan, line ${line}`);
  problems.push(...llmsProblems(files));
  for (const name of files.keys())
    if (/\.md$|(?:^|\/)llms(?:-full)?\.txt$/.test(name))
      for (const [, href] of withoutCode(text(name)).matchAll(
        /\]\(([^)\s]+)\)/g,
      )) {
        const problem = broken(href, missing);
        if (problem && !href.startsWith("#"))
          problems.push(`${name}: its link to ${href} ${problem}`);
      }
  return problems;
}

/** The page a Markdown copy belongs to: `index.md` is `/`, `common/routing.md` is `/common/routing/`. */
const pageOfCopy = (name: string) =>
  name === "index.md" ? "/" : `/${name.slice(0, -".md".length)}/`;

/**
 * What is wrong with the files for AI assistants: every page with a Markdown
 * copy is in `llms.txt` and `llms-full.txt`, and in its package's two files,
 * and none of them cites a plan.
 */
export function llmsProblems(files: Files): string[] {
  const problems: string[] = [];
  const text = (name: string) => {
    const content = files.get(name);
    return typeof content === "string" ? content : undefined;
  };
  const copies = [...files.keys()].filter((name) => name.endsWith(".md"));
  const check = (list: string, full: string, names: string[]) => {
    const listed = text(list);
    const all = text(full);
    if (listed === undefined || all === undefined) {
      for (const name of [list, full])
        if (text(name) === undefined) problems.push(`${name}: it is missing`);
      return;
    }
    const addresses = new Set(
      [...all.matchAll(/^URL: (\S+)$/gm)].map(([, url]) => url),
    );
    for (const name of names) {
      if (!listed.includes(`](${SITE.url}/${name})`))
        problems.push(`${list}: it does not list ${name}`);
      if (!addresses.has(SITE.url + pageOfCopy(name)))
        problems.push(`${full}: it does not hold ${name}`);
    }
    if (addresses.size !== names.length)
      problems.push(
        `${full}: it holds ${addresses.size} pages, not the ${names.length} with a Markdown copy`,
      );
  };
  check("llms.txt", "llms-full.txt", copies);
  for (const { slug } of sections) {
    const own = copies.filter(
      (name) => name === `${slug}.md` || name.startsWith(`${slug}/`),
    );
    if (own.length > 0) {
      check(`${slug}/llms.txt`, `${slug}/llms-full.txt`, own);
      if (!text("llms.txt")?.includes(`](${SITE.url}/${slug}/llms.txt)`))
        problems.push(`llms.txt: it does not link ${slug}/llms.txt`);
    }
  }
  for (const name of files.keys())
    if (/(?:^|\/)llms(?:-full)?\.txt$/.test(name))
      for (const line of citations.of(text(name) ?? ""))
        problems.push(`${name}: it cites a plan, line ${line}`);
  return problems;
}

/** Above this many bytes, a file for AI assistants gets a note: many cannot read one that long in one go. */
export const LLMS_NOTE_BYTES = 1024 * 1024;

/** A size in kilobytes, or in megabytes from one up. */
const size = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.round(bytes / 1024).toLocaleString("en")} KB`;

/** The size of each file for AI assistants, largest first, to print after a build. Reported, never refused. */
export function llmsSizes(files: Files): string[] {
  return [...files]
    .filter(([name]) => /(?:^|\/)llms(?:-full)?\.txt$/.test(name))
    .map(
      ([name, content]) =>
        [
          name,
          typeof content === "string"
            ? new TextEncoder().encode(content).length
            : content.length,
        ] as const,
    )
    .sort((a, b) => b[1] - a[1])
    .map(
      ([name, bytes]) =>
        `${name}: ${size(bytes)}, about ${Math.round(bytes / 4000).toLocaleString("en")}k tokens${bytes > LLMS_NOTE_BYTES ? `, over ${size(LLMS_NOTE_BYTES)}: many assistants cannot read it in one go` : ""}`,
    );
}

/** Markdown with its fenced code blocks taken out: what looks like a link in code is code. */
function withoutCode(markdown: string): string {
  let code = false;
  return markdown
    .split("\n")
    .filter((line) => {
      if (line.startsWith("```")) code = !code;
      return !code && !line.startsWith("```");
    })
    .join("\n");
}
