/** The build, and the audit that guards it: each of its checks must fire when it should. */
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import {
  audit,
  decode,
  LLMS_NOTE_BYTES,
  llmsSizes,
  REDIRECT_RULES_LIMIT,
} from "../src/audit";
import type { Files } from "../src/build";
import { buildSite, changes, closeSearch } from "../src/build";
import { plainMarkdown, renderMarkdown, webpSize } from "../src/markdown";
import { serveSite } from "../deploy/serve";
import {
  describe as describePlan,
  liveChecks,
  plan,
  COMMIT_TOGETHER,
  publishedAfter,
  recordPublished,
  SKILL_BUILD,
  sitemapPages,
} from "../scripts/deploy";
import { defaultRoot, REPO } from "../src/pages";
import { SITE, sections } from "../src/sections";
import { answer } from "../src/serve";

// Most tests here audit the whole site with a file or two changed. The
// audit reads again only what changed since its last three runs, so after
// the first one, below, each takes about 1 s on a quiet 16-core machine at
// 914 pages (measured), against 5 to 6 s for a whole one; the first one
// costs a whole audit. Under the gate's load an audit took 3 to 5 times as
// long, so 30 s leaves room for two of them in a test.
setDefaultTimeout(30_000);

let built: Files;
/** What the first audit of the build found: shared, since every test's audit reads what it read. */
let clean: string[];
// Four test files build the site at once. At 914 pages each build took 58 s
// on this 16-core machine at a load of 20 to 44 (measured 2026-12-30); at a
// load of 64, beside another build, all four ran past 180 s. Its first
// audit, which reads every page, takes 5 to 6 s more, and 20 s at a load of
// 40: 360 s.
beforeAll(async () => {
  built = await buildSite({
    production: true,
    redirects: { "/security/throttling/": "/security/rate-limits/" },
  });
  clean = await audit(built, { production: true });
}, 360_000);
afterAll(() => closeSearch());

const GUIDE = "security/rate-limits/index.html";
/** A host no DNS answers for: `.invalid` is reserved (RFC 6761). */
const UNRESOLVABLE = "https://bunnery-docs-check.invalid";

describe("audit", () => {
  test("finds nothing wrong with the site", () => {
    expect(clean).toEqual([]);
  });

  /** What to break: the file, the text to find in it, what to put there, and the problem it must report. */
  const breaks: [
    file: string,
    find: string | RegExp,
    put: string,
    problem: string,
  ][] = [
    [GUIDE, /<title>[^<]*/, "<title>", "it has no title"],
    [GUIDE, "<title>", `<title>${"long ".repeat(12)}`, "its title has"],
    [
      GUIDE,
      /<title>[^<]*/,
      "<title>Limit login attempts in Bun | bunnery",
      "the same title as",
    ],
    [
      GUIDE,
      /name="description" content="[^"]*/,
      'name="description" content="',
      "it has no description",
    ],
    [GUIDE, "<h1", "<h2", "exactly one h1"],
    [GUIDE, "<h2 id", "<h4 id", "its headings skip a level"],
    [
      GUIDE,
      "<meta charSet",
      '<meta name="robots" content="noindex"/><meta charSet',
      "may not list it",
    ],
    [
      "404.html",
      'content="noindex"',
      'content="index"',
      "search engines may list it",
    ],
    [
      GUIDE,
      'href="/security/quick-start/"',
      'href="/security/quick-strat/"',
      "goes to no page",
    ],
    [
      GUIDE,
      'href="/security/quick-start/"',
      'href="/security/throttling/"',
      "a page that has moved",
    ],
    [
      GUIDE,
      'href="#next"',
      'href="#nxet"',
      "names a heading that is not there",
    ],
    [
      GUIDE,
      'href="https://github.com/',
      'href="http://github.com/',
      "is neither https nor",
    ],
    [
      "security/course/control-plane/index.html",
      / width="1280" height="800"/,
      "",
      "has no width and height",
    ],
    [
      "security/course/control-plane/index.html",
      /alt="The Analytics screen[^"]*"/,
      'alt=""',
      "has no alt text",
    ],
    [
      GUIDE,
      'href="/assets/site',
      'href="/assets/gone',
      "which this site does not have",
    ],
    [GUIDE, "<h1", '<img src="/apple-touch-icon.png"><h1', "has no alt text"],
    [
      GUIDE,
      "<h1",
      '<img src="/apple-touch-icon.png" alt="A"><h1',
      "has no width and height",
    ],
    [
      GUIDE,
      "<h1",
      '<img src="/apple-touch-icon.png" alt="A"><h1',
      "is not WebP or SVG",
    ],
    [
      GUIDE,
      "<h1",
      `<script>${crypto.randomUUID().repeat(90)}${Bun.SHA512.hash("a", "hex").repeat(9)}${Array.from({ length: 90 }, () => crypto.randomUUID()).join("")}</script><h1`,
      "its script weighs",
    ],
    [
      GUIDE,
      'rel="canonical" href="https://bunnery.',
      'rel="canonical" href="https://www.',
      "canonical",
    ],
    [GUIDE, 'property="og:title"', 'property="title"', "it has no og:title"],
    [
      GUIDE,
      "/cards/security.png",
      "/cards/none.png",
      "its preview picture does not exist",
    ],
    [
      GUIDE,
      "/cards/security.png",
      "/apple-touch-icon.png",
      "is not 1200 by 630",
    ],
    [GUIDE, '{"@context"', '{"@context', "structured data cannot be read"],
    [GUIDE, '"dateModified"', '"date"', "no TechArticle with a dateModified"],
    [GUIDE, "SecurityModule", "Securitymodule", "its HTML lacks the text"],
    [GUIDE, "ticket machine", "machine", "its HTML lacks the text"],
    [
      "security/throttling/index.html",
      "url=/security/rate-limits/",
      "url=/gone/",
      "which is not a page",
    ],
    ["sitemap.xml", /<url>.*\n/, "", "does not list exactly the pages"],
    ["robots.txt", "Sitemap", "Map", "does not name the sitemap"],
    ["llms.txt", "rate-limits.md", "rate-limit.md", "goes to no page"],
    [
      "llms.txt",
      "/security/rate-limits.md)",
      "/security/rate-limits/)",
      "llms.txt: it does not list security/rate-limits.md",
    ],
    [
      "llms-full.txt",
      `URL: ${SITE.url}/security/rate-limits/\n`,
      "",
      "llms-full.txt: it does not hold security/rate-limits.md",
    ],
    [
      "llms.txt",
      "/security/llms.txt)",
      "/security/)",
      "llms.txt: it does not link security/llms.txt",
    ],
    [
      "security/llms.txt",
      "/security/rate-limits.md)",
      "/security/rate-limits/)",
      "security/llms.txt: it does not list security/rate-limits.md",
    ],
    [
      "security/llms-full.txt",
      `URL: ${SITE.url}/security/rate-limits/\n`,
      "",
      "security/llms-full.txt: it does not hold security/rate-limits.md",
    ],
    [
      "common/llms.txt",
      "/common/routing.md)",
      "/common/routes.md)",
      "common/llms.txt: its link to https://bunnery.kingsleyweb.net/common/routes.md goes to no page",
    ],
    [
      "jobs/llms-full.txt",
      /$/,
      "\nSee the plan's evidence E2.\n",
      "jobs/llms-full.txt: it cites a plan",
    ],
    [
      "security/quick-start.md",
      "/security/rate-limits/",
      "/security/limits/",
      "goes to no page",
    ],
    // The page rules of src/standards.ts, read from the built files.
    [
      GUIDE,
      /property="og:title" content="[^"]*/,
      'property="og:title" content="Rate limits"',
      "a search needs at least 25",
    ],
    [
      GUIDE,
      /name="description" content="[^"]*/,
      'name="description" content="Limits, in short."',
      "no page may have under 120",
    ],
    [
      "security/rate-limits.md",
      "## Next",
      "## After this",
      "no ## Next and a link under it",
    ],
    [
      GUIDE,
      /"name":"Rate limits","item"/,
      '"name":"Bans","item"',
      'its menu name "Bans" is also',
    ],
    // The richer structured data.
    [GUIDE, '"about"', '"abut"', "no TechArticle with a about"],
    [GUIDE, '"isPartOf"', '"partOf"', "no TechArticle with a isPartOf"],
    [GUIDE, '"dependencies"', '"needs"', "no TechArticle with a dependencies"],
    [
      GUIDE,
      /"datePublished":"[^"]*"/,
      '"datePublished":"2999-01-01"',
      "published after it changed",
    ],
  ];
  test.each(breaks)(
    "%s: %p to %p says it: %s",
    async (file, find, put, problem) => {
      const before = built.get(file) as string;
      const after = before.replace(find, put);
      expect(after).not.toBe(before);
      const problems = await audit(new Map(built).set(file, after), {
        production: true,
      });
      expect(problems.join("\n")).toContain(problem);
    },
  );

  test("a page that cites a plan, and prose that only looks like one", async () => {
    const page = "security/rate-limits.md";
    const cited = [
      "This follows the bun-security plan §3.5.",
      "It was measured (the plan's evidence E2).",
      "See [the sub-plan](https://github.com/x/y/blob/develop/docs/plans/a/README.md).",
      "It landed in PR-C1.",
    ];
    // The negative control: an RFC's section and a hosting plan are not plans.
    const plain = [
      "It follows RFC 9111 §5.2.",
      "The free plan allows 100,000 reads a day.",
    ];
    // One audit of the whole site takes about 5 s on a quiet machine, so
    // every line goes on one page, each on a line of its own, which the
    // audit names by number.
    const text = built.get(page) as string;
    const first = text.split("\n").length + 1;
    const lines = [...cited, ...plain];
    const problems = (
      await audit(new Map(built).set(page, `${text}\n${lines.join("\n")}\n`), {
        production: true,
      })
    ).filter((problem) => problem.includes("it cites a plan"));
    expect(problems).toEqual(
      cited.map(
        (line, index) =>
          `${page}: it cites a plan, line ${first + index}: ${line}`,
      ),
    );
  });

  test("what looks like a link inside a code block is code", async () => {
    // Code from a README, as @bunnery/client's validation section has it.
    const code = "expect(code).not.toMatch(/[\"'](?:node|bun):/);";
    const html = (built.get(GUIDE) as string).replace(
      "</main>",
      `<pre><code>${Bun.escapeHTML(code)}</code></pre></main>`,
    );
    const md = (fence: boolean) =>
      `${built.get("security/rate-limits.md") as string}\n${fence ? "```ts\n" : ""}${code}\n${fence ? "```\n" : ""}`;
    const problems = async (fence: boolean) =>
      (
        await audit(
          new Map(built)
            .set(GUIDE, html)
            .set("security/rate-limits.md", md(fence)),
          { production: true },
        )
      ).join("\n");
    const fenced = await problems(true);
    expect(fenced).not.toContain("?:node|bun");
    expect(fenced).not.toContain("lacks the text");
    // The negative control: out of a fence, it is a link, and a broken one.
    expect(await problems(false)).toContain("its link to ?:node|bun");
  }, 30_000);

  test("an entity shown in a code block is read once", async () => {
    // An HTML escaper's code: the HTML writer spells its "&" as "&#x26;".
    const code = 'text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");';
    const written = code.replaceAll("&", "&#x26;").replaceAll("<", "&#x3C;");
    /** A built file's text. */
    const textOf = (name: string): string => {
      const content = built.get(name);
      if (typeof content !== "string") throw new Error(`${name} is not text`);
      return content;
    };
    const problems = async (shown: string) =>
      (
        await audit(
          new Map(built)
            .set(
              GUIDE,
              textOf(GUIDE).replace(
                "</main>",
                `<pre><code>${shown}</code></pre></main>`,
              ),
            )
            .set(
              "security/rate-limits.md",
              `${textOf("security/rate-limits.md")}\n\`\`\`ts\n${code}\n\`\`\`\n`,
            ),
          { production: true },
        )
      ).join("\n");
    expect(await problems(written)).not.toContain("lacks the text");
    // The negative control: code that shows "&" where "&amp;" is written.
    expect(
      await problems(written.replaceAll("&#x26;amp;", "&#x26;")),
    ).toContain("lacks the text");
  }, 30_000);

  test("a page without a link to it, and a lost address", async () => {
    const files = new Map(built);
    for (const [name, content] of built)
      if (name.endsWith(".html") && typeof content === "string")
        files.set(
          name,
          content.replaceAll('href="/security/quick-start/"', 'href="/"'),
        );
    const problems = await audit(files, {
      production: true,
      published: ["/security/old/"],
    });
    expect(problems).toContain("/security/quick-start/: no link leads to it");
    expect(problems.join("\n")).toContain("/security/old/: it was live once");
    // Every page links to the quick start from its menu, so this audit reads
    // every page again: 4.4 s on a quiet machine, 20 s at a load of 40.
  }, 90_000);

  // It builds the whole site again and audits it twice, which grows with
  // every page: past 5 s under a parallel run once the site passed 250 pages,
  // and at 900 pages about 37 s on a quiet 16-core machine (a 27 s build and
  // two 5 s audits; 20.5 s idle on 2026-12-30, the audit of the build
  // remembered), so it has a build's allowance, as the build hooks do.
  test("a test copy keeps search engines out", async () => {
    expect((await audit(built)).join("\n")).toContain(
      "search engines may list it",
    );
    expect(await audit(await buildSite())).toEqual([]);
  }, 300_000);
});

describe("the files for AI assistants", () => {
  const text = (name: string) => built.get(name) as string;
  const addresses = (name: string) =>
    [...text(name).matchAll(/^URL: (\S+)$/gm)].map(([, url]) =>
      url.replace(SITE.url, ""),
    );

  test("llms-full.txt holds every page, in the menus' order, each under its title and address", () => {
    const copies = [...built.keys()].filter((name) => name.endsWith(".md"));
    const order = addresses("llms-full.txt");
    expect(order).toHaveLength(copies.length);
    expect(order.slice(0, 6)).toEqual([
      "/",
      "/ai-agents/",
      "/start/",
      // A page under a site page follows it.
      "/start/new-app/",
      "/words/",
      "/security/",
    ]);
    expect(order.indexOf("/common/quick-start/")).toBeLessThan(
      order.indexOf("/common/routing/"),
    );
    expect(text("llms-full.txt")).toContain(
      `# Routes and URL parameters in Bun\n\nURL: ${SITE.url}/common/routing/\n\nA server gets requests`,
    );
  });

  test("each package has its own two files, which llms.txt links", () => {
    expect(addresses("common/llms-full.txt")[0]).toBe("/common/");
    expect(
      addresses("common/llms-full.txt").every((url) =>
        url.startsWith("/common/"),
      ),
    ).toBe(true);
    // Its list follows the menu's groups.
    const groups = [...text("common/llms.txt").matchAll(/^## (.+)$/gm)].map(
      ([, title]) => title,
    );
    expect(groups.slice(0, 3)).toEqual([
      "Overview",
      "Start here",
      "One idea at a time",
    ]);
    expect(text("llms.txt")).toContain(`(${SITE.url}/common/llms-full.txt)`);
  });

  test("a package's missing file is a problem", async () => {
    const files = new Map(built);
    files.delete("common/llms-full.txt");
    expect((await audit(files, { production: true })).join("\n")).toContain(
      "common/llms-full.txt: it is missing",
    );
  });

  test("their sizes are reported, and a long one only gets a note", async () => {
    const sizes = llmsSizes(built);
    expect(sizes[0]).toStartWith("llms-full.txt: ");
    expect(sizes).toHaveLength(
      [...built.keys()].filter((name) => name.endsWith("llms.txt")).length * 2,
    );
    const long = new Map(built).set(
      "sql/llms-full.txt",
      `${text("sql/llms-full.txt")}${"x".repeat(LLMS_NOTE_BYTES)}`,
    );
    expect(llmsSizes(long).join("\n")).toMatch(
      /sql\/llms-full\.txt: [\d.]+ MB, about \d+k tokens, over 1\.0 MB/,
    );
    expect(await audit(long, { production: true })).toEqual([]);
  });
});

describe("a plain web server", () => {
  const get = (path: string) =>
    answer(built, new Request(`http://localhost${path}`));

  test("pages, missing pages and folders", async () => {
    expect(get("/security/rate-limits/").status).toBe(200);
    expect(get("/security/rate-limits").headers.get("location")).toBe(
      "/security/rate-limits/",
    );
    const missing = get("/security/nothing/");
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("There is no page here");
  });

  test("a moved page sends the reader on, with and without the host's help", async () => {
    expect(await get("/security/throttling/").text()).toContain(
      "url=/security/rate-limits/",
    );
    expect(built.get("_redirects")).toContain(
      "/security/throttling /security/rate-limits/ 301\n",
    );
    expect(built.get("sitemap.xml")).not.toContain("/security/throttling");
  });

  test("every page's address without its last / is sent on for good", async () => {
    const rules = (built.get("_redirects") as string).split("\n");
    for (const url of sitemapPages(built.get("sitemap.xml") as string))
      if (url !== "/")
        expect(rules).toContain(`${url.slice(0, -1)} ${url} 301`);
    expect(rules).not.toContain(" / 301");
    // Cloudflare allows only so many rules: past them the audit refuses.
    const files = new Map(built);
    files.set(
      "_redirects",
      Array.from(
        { length: REDIRECT_RULES_LIMIT + 1 },
        (_, i) => `/old-${i} /start/ 301`,
      ).join("\n"),
    );
    expect((await audit(files, { production: true })).join("\n")).toContain(
      `_redirects: it has ${REDIRECT_RULES_LIMIT + 1} rules`,
    );
  });
});

describe("pages", () => {
  test.each([
    ["import x from 'x'", "a page has no import"],
    ["Two is {1 + 1}", "a page has no import"],
    ["<div>hello</div>", "<div> is not one of"],
    ["<Tab title={'a'}>\nhello\n</Tab>", 'takes only "quoted text"'],
    ["```tss\nlet a\n```", "tss"],
    ["```ts twoslash\nconst a: string = 1\n```", "not assignable"],
  ])("%p is refused", async (source, problem) => {
    await expect(renderMarkdown(`Text\n\n${source}\n`)).rejects.toThrow(
      problem,
    );
  });

  test("a link to a page that is not written yet is plain text", async () => {
    const source =
      "See [bans](/security/bans/#why) and [limits](/security/rate-limits/).";
    const planned = new Set(["/security/bans/"]);
    const { html } = await renderMarkdown(source, planned);
    expect(html).toContain("<span>bans (being written)</span>");
    expect(html).toContain('<a href="/security/rate-limits/">limits</a>');
    expect(plainMarkdown(source, "https://x.test", planned)).toBe(
      "See bans (being written) and [limits](https://x.test/security/rate-limits/).",
    );
  });

  test("the site's own pages sit at the top, outside every section", () => {
    for (const name of ["start", "words"]) {
      const html = built.get(`${name}/index.html`) as string;
      expect(html).toContain(
        '<main id="main" class="page" data-pagefind-body="">',
      );
      // The site's menu beside it, as a guide has, and not the home page's hero.
      expect(html).toContain('<div class="frame"><nav id="site-menu"');
      expect(html).not.toContain('class="hero"');
    }
  });

  test("a page below the top needs a section", async () => {
    const folder = await mkdtemp(join(tmpdir(), "site-top-"));
    try {
      const front =
        "---\ntitle: A page\nnavTitle: Page\ndescription: A page.\n---\n\nText.\n";
      await Bun.write(join(folder, "index.mdx"), front);
      await Bun.write(join(folder, "notes/page.mdx"), front);
      await expect(buildSite({ content: folder })).rejects.toThrow(
        "notes/page.mdx: no section in src/sections.ts has it",
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  test.each([
    [
      "relatd:\n  - /security/ai-agents/",
      'has "relatd", which no page may have',
    ],
    ["related: /security/ai-agents/", "must be a list of addresses"],
    ["related:\n  - security/ai-agents", "must be a list of addresses"],
    [
      `related:\n${Array.from({ length: 7 }, (_, n) => `  - /security/p${n}/`).join("\n")}`,
      "names 7 pages; 6 fit",
    ],
    [
      "related:\n  - /security/ai-agents/\n  - /security/ai-agents/",
      "names /security/ai-agents/ twice",
    ],
    ["related:\n  - /security/a/", "names the page itself"],
    [
      "related:\n  - /security/gone/",
      "names /security/gone/, which is not a page",
    ],
  ])("the --- block %p is refused", async (extra, problem) => {
    const folder = await mkdtemp(join(tmpdir(), "site-related-"));
    try {
      await Bun.write(
        join(folder, "security/a.mdx"),
        `---\ntitle: A page\nnavTitle: Page\ndescription: A page.\n${extra}\n---\n\nText.\n`,
      );
      await expect(buildSite({ content: folder })).rejects.toThrow(problem);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  test("a related: list is drawn at the guide's foot, with each page's title and description, and kept in its Markdown copy", () => {
    const html = built.get("common/behind-a-proxy/index.html") as string;
    const foot = html.slice(html.indexOf('<section class="prose related"'));
    expect(foot).toStartWith(
      '<section class="prose related" aria-labelledby="related-guides" data-pagefind-ignore=""><h2 id="related-guides">Related guides</h2>',
    );
    for (const url of [
      "/security/behind-a-proxy/",
      "/auth/how-to/real-ip-behind-a-proxy/",
    ]) {
      const other = built.get(`${url.slice(1)}index.html`) as string;
      const title = /property="og:title" content="([^"]*)"/.exec(other)![1];
      expect(foot).toContain(`<a href="${url}">${title}</a>`);
    }
    const copy = built.get("common/behind-a-proxy.md") as string;
    expect(copy).toMatch(
      /\n## Related guides\n\n- \[[^\]]+\]\(https:\/\/bunnery\.kingsleyweb\.net\/security\/behind-a-proxy\/\): .+\n/,
    );
    expect(built.get("common/llms-full.txt") as string).toContain(
      "## Related guides",
    );
  });

  test("a package's own page lists the other packages' guides that use it", () => {
    const html = built.get("common/index.html") as string;
    const start = html.indexOf('<section class="prose used-with"');
    const part = html.slice(start, html.indexOf("</section>", start));
    expect(part).toStartWith(
      '<section class="prose used-with" aria-labelledby="used-with-other-packages" data-pagefind-ignore=""><h2 id="used-with-other-packages">Used with other packages</h2>',
    );
    // Each one links to a page of @bunnery/common, and none is itself one.
    const listed = [...part.matchAll(/<li><a href="([^"]+)"/g)].map(
      ([, url]) => url,
    );
    expect(listed.length).toBeGreaterThan(3);
    for (const url of listed) {
      expect(url).not.toStartWith("/common/");
      const page = built.get(`${url.slice(1)}index.html`) as string;
      const prose = page.slice(page.indexOf('<div class="prose"'));
      expect(prose).toContain('href="/common/');
    }
    // A page of its own section is never listed, and a guide is, not a reference page.
    expect(listed.some((url) => url.includes("/reference/"))).toBe(false);
  });

  test("structured data names the package, the site and the Bun a guide needs", () => {
    const html = built.get(GUIDE) as string;
    const graph = (
      JSON.parse(/application\/ld\+json">(.*?)<\/script>/.exec(html)![1]) as {
        "@graph": Record<string, unknown>[];
      }
    )["@graph"];
    const of = (type: string) =>
      graph.find((one) => [one["@type"]].flat().includes(type))!;
    const article = of("TechArticle");
    expect(article.datePublished).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(article.dependencies).toBe("Bun 1.4.2 or later");
    expect(article.about).toEqual({ "@id": `${SITE.url}/security/#package` });
    expect(article.isPartOf).toEqual({ "@id": `${SITE.url}/#website` });
    expect(of("SoftwareSourceCode")).toMatchObject({
      "@id": `${SITE.url}/security/#package`,
      name: "@bunnery/security",
      codeRepository: `${SITE.repo}/tree/develop/packages/security`,
      programmingLanguage: "TypeScript",
      runtimePlatform: "Bun",
    });
    expect(of("WebSite")).toMatchObject({ "@id": `${SITE.url}/#website` });
    const title = /property="og:title" content="([^"]*)"/.exec(html)![1];
    expect(html).toContain(
      `<meta property="og:image:alt" content="@bunnery/security guide: ${title}"/>`,
    );
    expect(html).toContain(
      '<meta property="article:section" content="@bunnery/security"/>',
    );
    expect(html).toMatch(
      /<meta property="article:modified_time" content="\d{4}-\d\d-\d\d"\/>/,
    );
    // A first step and a reference say how hard they are; other guides do not.
    const level = (file: string) =>
      /"proficiencyLevel":"(\w+)"/.exec(built.get(file) as string)?.[1];
    expect(level("security/quick-start/index.html")).toBe("Beginner");
    expect(level("security/course/bans/index.html")).toBe("Beginner");
    expect(level("security/reference/limits/index.html")).toBe("Expert");
    expect(level(GUIDE)).toBeUndefined();
    // A package's own page lists its guides, in its menu's order.
    const own = built.get("security/index.html") as string;
    const list = (
      JSON.parse(/application\/ld\+json">(.*?)<\/script>/.exec(own)![1]) as {
        "@graph": { "@type": string; itemListElement?: { url: string }[] }[];
      }
    )["@graph"].find((one) => one["@type"] === "ItemList")!;
    const menu = sections
      .find(({ slug }) => slug === "security")!
      .menu.flatMap(({ pages }) => pages)
      .map((name) => `${SITE.url}/security/${name}/`);
    expect(list.itemListElement!.map(({ url }) => url)).toEqual(menu);
  });

  test("a block that needs an outside service needs a You will need line before it, and its mark shows nowhere", async () => {
    const block =
      '```sh title="Terminal" needs="a Google OAuth client"\nbun server.ts\n```\n';
    const folder = await mkdtemp(join(tmpdir(), "site-needs-"));
    try {
      await Bun.write(
        join(folder, "security/a.mdx"),
        `---\ntitle: A page\nnavTitle: Page\ndescription: A page.\n---\n\nText.\n\n${block}\n**You will need** a Google OAuth client.\n`,
      );
      await expect(buildSite({ content: folder })).rejects.toThrow(
        'security/a.mdx: a block has needs=, and no "**You will need**" line comes before it',
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
    const said = `**You will need** a Google OAuth client.\n\n${block}`;
    const { html } = await renderMarkdown(said);
    expect(html).not.toContain("needs");
    expect(plainMarkdown(said, SITE.url)).not.toContain("needs=");
  });

  test("a site page may have pages one level under it, and no deeper", async () => {
    const folder = await mkdtemp(join(tmpdir(), "site-under-"));
    try {
      const front =
        "---\ntitle: A page\nnavTitle: Page\ndescription: A page.\n---\n\nText.\n";
      await Bun.write(join(folder, "index.mdx"), front);
      await Bun.write(join(folder, "notes.mdx"), front);
      await Bun.write(join(folder, "notes/page.mdx"), front);
      const error = await buildSite({ content: folder }).then(
        () => undefined,
        (failure: unknown) => String(failure),
      );
      expect(error ?? "").not.toContain("no section in src/sections.ts has it");
      // Negative control: two levels under a site page still needs a section.
      await Bun.write(join(folder, "notes/deeper/page.mdx"), front);
      await expect(buildSite({ content: folder })).rejects.toThrow(
        "notes/deeper/page.mdx: no section in src/sections.ts has it",
      );
      await rm(join(folder, "notes/deeper"), { recursive: true });
      // And so does a page under a site page that does not exist.
      await Bun.write(join(folder, "missing/page.mdx"), front);
      await expect(buildSite({ content: folder })).rejects.toThrow(
        "missing/page.mdx: no section in src/sections.ts has it",
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  test("the Markdown copy has no tags and no build notes", () => {
    const copy = built.get("security/rate-limits.md") as string;
    expect(copy).toContain('**NestJS**\n\n```ts title="main.ts"\n');
    expect(copy).not.toMatch(/<Tab|from="|twoslash/);
  });

  test("a step keeps its number in the text, and code in its heading", async () => {
    const { html, headings } = await renderMarkdown(
      "## 2. Write `server.ts` now\n",
    );
    expect(html).toBe(
      '<h2 id="2-write-serverts-now" class="step"><span>2<i>. </i></span>Write <code>server.ts</code> now</h2>',
    );
    expect(headings[0].text).toBe("2. Write server.ts now");
  });

  test("a picture of the site gets its size, read from the WebP file", async () => {
    const { html } = await renderMarkdown(
      "![The dashboard](/security/course/dashboard-bans.webp)\n",
    );
    expect(html).toContain('width="1280" height="800"');
    expect(html).toContain('loading="lazy"');
    // A picture the site does not have is left for the audit to report.
    const missing = await renderMarkdown("![Gone](/nothing-here.webp)\n");
    expect(missing.html).not.toContain("width=");
  });

  test("webpSize reads the three kinds of WebP header", () => {
    const header = (chunk: string, size: number[]) => {
      const bytes = new Uint8Array(30);
      bytes.set(new TextEncoder().encode(`RIFF\0\0\0\0WEBP${chunk}`));
      bytes.set(size, chunk === "VP8 " ? 26 : chunk === "VP8L" ? 21 : 24);
      return bytes;
    };
    // Lossy: 14-bit width and height, little-endian.
    expect(webpSize(header("VP8 ", [0x00, 0x05, 0x20, 0x03]))).toEqual({
      width: 1280,
      height: 800,
    });
    // Lossless: width - 1 and height - 1, 14 bits each, packed.
    const bits = 1279 | (799 << 14);
    const packed = [
      bits & 255,
      (bits >> 8) & 255,
      (bits >> 16) & 255,
      bits >>> 24,
    ];
    expect(webpSize(header("VP8L", packed))).toEqual({
      width: 1280,
      height: 800,
    });
    // Extended: width - 1 and height - 1, 24 bits each.
    expect(
      webpSize(header("VP8X", [0xff, 0x04, 0x00, 0x1f, 0x03, 0x00])),
    ).toEqual({ width: 1280, height: 800 });
    expect(webpSize(new TextEncoder().encode("<svg></svg>"))).toBeUndefined();
  });

  test("a repeated heading gets an address of its own", async () => {
    const { headings } = await renderMarkdown("## Next\n\n## Next\n");
    expect(headings.map(({ id }) => id)).toEqual(["next", "next-1"]);
  });

  test("a page's date is the day of its last change", async () => {
    const folder = await mkdtemp(join(tmpdir(), "site-dates-"));
    const git = (cwd: string, ...args: string[]) =>
      $`git ${args}`
        .cwd(cwd)
        .env({
          PATH: Bun.env.PATH,
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_AUTHOR_NAME: "t",
          GIT_AUTHOR_EMAIL: "t@t.test",
          GIT_COMMITTER_NAME: "t",
          GIT_COMMITTER_EMAIL: "t@t.test",
          GIT_COMMITTER_DATE: "2026-01-02T12:00:00Z",
        })
        .quiet();
    const repo = join(folder, "repo");
    await Bun.write(join(repo, "site/content/old.mdx"), "old");
    await Bun.write(join(repo, "site/content/edited.mdx"), "old");
    await git(repo, "init", "-q");
    await git(repo, "add", ".");
    await git(repo, "commit", "-qm", "one");
    await Bun.write(join(repo, "site/content/edited.mdx"), "new");
    const today = new Date().toISOString().slice(0, 10);
    const changed = await changes(repo);
    expect(changed("site/content/old.mdx")).toBe("2026-01-02");
    expect(changed("site/content/edited.mdx")).toBe(today);
    expect(changed("site/content/new.mdx")).toBe(today);

    await git(repo, "commit", "-qam", "two");
    await git(folder, "clone", "-q", "--depth=1", `file://${repo}`, "shallow");
    await expect(changes(join(folder, "shallow"))).rejects.toThrow(
      "shallow clone",
    );
    await rm(folder, { recursive: true });
  });
});

/**
 * The deploy: `deploy/serve.ts` serving the build above as a host must (a
 * page, a moved page's real 301, a 404 with the site's page, the slash rule),
 * the live checks `deploy.ts` runs after an upload, asked of that server, and
 * `deploy.ts --dry-run`'s plan. It reuses this file's build rather than making
 * another: a third whole build in a parallel run slowed the others' tests past
 * their limits. Nothing here reaches the network.
 */
describe("deploy", () => {
  const home = join(import.meta.dir, "..");
  /** The moved page planted in the build above: `redirects.json` has none yet. */
  const MOVED: [string, string] = [
    "/security/throttling/",
    "/security/rate-limits/",
  ];
  let scratch: string;
  let dist: string;
  let bare: string;
  let server: Bun.Server<undefined>;
  let withoutRules: Bun.Server<undefined>;

  beforeAll(async () => {
    const root = defaultRoot(REPO);
    await mkdir(root, { recursive: true });
    scratch = await mkdtemp(join(root, "deploy-test-"));
    dist = join(scratch, "dist");
    bare = join(scratch, "bare");
    for (const [name, content] of built) {
      await Bun.write(join(dist, name), content);
      // The negative control: the same site with no `_redirects`, as a host
      // that ignores the file serves it.
      if (name !== "_redirects") await Bun.write(join(bare, name), content);
    }
    server = await serveSite(dist, 0);
    withoutRules = await serveSite(bare, 0);
  }, 60_000);

  afterAll(async () => {
    await server?.stop(true);
    await withoutRules?.stop(true);
    await rm(scratch, { recursive: true, force: true });
  });

  const ask = (path: string, at = server) =>
    fetch(new URL(path, at.url), { redirect: "manual" });

  describe("deploy/serve.ts", () => {
    test("a page answers 200 with its HTML", async () => {
      const page = await ask("/start/");
      expect(page.status).toBe(200);
      expect(page.headers.get("content-type")).toContain("text/html");
      expect(await page.text()).toBe(
        readFileSync(join(dist, "start/index.html"), "utf8"),
      );
    });

    test("a moved page answers a real 301 to a page that exists", async () => {
      for (const from of [MOVED[0], MOVED[0].slice(0, -1)]) {
        const moved = await ask(from);
        expect(moved.status).toBe(301);
        expect(moved.headers.get("location")).toBe(MOVED[1]);
      }
      expect((await ask(MOVED[1])).status).toBe(200);
      // The negative control: without `_redirects`, the old address is the
      // page the build wrote there, which sends the reader on, with a 200.
      const page = await ask(MOVED[0], withoutRules);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain(`url=${MOVED[1]}"`);
    });

    test("a missing address answers 404 with the site's 404.html", async () => {
      for (const path of [
        "/no-such-page/",
        "/no-such-page",
        "/start/nope.txt",
      ]) {
        const lost = await ask(path);
        expect(lost.status).toBe(404);
        expect(await lost.text()).toBe(
          readFileSync(join(dist, "404.html"), "utf8"),
        );
      }
    });

    test("an address without its last / goes to the one with it", async () => {
      const bareAddress = await ask("/start");
      expect(bareAddress.status).toBe(301);
      expect(bareAddress.headers.get("location")).toBe("/start/");
      // The negative control: a file is served as it is, not sent on.
      expect((await ask("/robots.txt")).status).toBe(200);
    });

    test("nothing outside the folder is reachable", async () => {
      for (const path of ["/%2e%2e/package.json", "/..%2fpackage.json"])
        expect((await ask(path)).status).toBe(404);
    });
  });

  describe("the live checks", () => {
    test("pass against a host that answers as it should", async () => {
      const checks = await liveChecks({
        url: server.url.href,
        page: "/start/",
        moved: MOVED,
        target: "server",
      });
      expect(checks.filter((c) => !c.ok)).toEqual([]);
      expect(checks).toHaveLength(4);
    });

    test("fail on a host with no real 301, and accept it from GitHub Pages", async () => {
      const options = {
        url: withoutRules.url.href,
        page: "/start/",
        moved: MOVED,
      };
      const asServer = await liveChecks({ ...options, target: "server" });
      expect(asServer.filter((c) => !c.ok).map((c) => c.what)).toEqual([
        `${MOVED[0]} answers 301 to ${MOVED[1]}`,
      ]);
      const asPages = await liveChecks({ ...options, target: "github" });
      expect(asPages.filter((c) => !c.ok)).toEqual([]);
    });

    test("fail on a host that answers 200 for everything", async () => {
      const always = Bun.serve({
        port: 0,
        fetch: () => new Response("<!doctype html>", { status: 200 }),
      });
      try {
        const checks = await liveChecks({
          url: always.url.href,
          page: "/start/",
          moved: MOVED,
          target: "cloudflare",
        });
        expect(checks.filter((c) => !c.ok)).toHaveLength(3);
      } finally {
        await always.stop(true);
      }
    });

    test("fail on a 307 for the missing /, which is temporary, and pass on a 308", async () => {
      for (const status of [307, 308]) {
        // The good host, except that `/start` answers `status`.
        const host = Bun.serve({
          port: 0,
          fetch: (request) => {
            const { pathname } = new URL(request.url);
            return pathname === "/start"
              ? new Response(null, { status, headers: { location: "/start/" } })
              : fetch(new URL(pathname, server.url), { redirect: "manual" });
          },
        });
        try {
          const checks = await liveChecks({
            url: host.url.href,
            page: "/start/",
            moved: MOVED,
            target: "cloudflare",
          });
          expect(checks.filter((c) => !c.ok).map((c) => c.why)).toEqual(
            status === 307 ? ["307 /start/"] : [],
          );
        } finally {
          await host.stop(true);
        }
      }
    });

    test("report a host that does not answer, naming the address and the code", async () => {
      const closed = Bun.serve({ port: 0, fetch: () => new Response() });
      const refused = closed.url.href;
      await closed.stop(true);
      for (const [url, code] of [
        [UNRESOLVABLE, "ENOTFOUND"],
        [refused, "ECONNREFUSED"],
      ]) {
        const checks = await liveChecks({
          url,
          page: "/start/",
          moved: MOVED,
          target: "cloudflare",
        });
        expect(checks).toHaveLength(4);
        for (const c of checks) {
          expect(c.ok).toBe(false);
          expect(c.why).toStartWith(`no answer from ${new URL(url).origin}/`);
          expect(c.why).toEndWith(`: ${code}`);
        }
      }
    });

    test("deploy.ts reports them as failed checks and exits 1, instead of crashing", async () => {
      const before = await Bun.file(join(home, "published.json")).text();
      const child = Bun.spawn(
        [
          "bun",
          "scripts/deploy.ts",
          "--to",
          "server",
          "--target",
          join(scratch, "uploaded"),
          "--dist",
          dist,
          "--url",
          UNRESOLVABLE,
        ],
        { cwd: home, stdout: "pipe", stderr: "pipe" },
      );
      const [out, err] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      expect(await child.exited).toBe(1);
      expect(err).not.toContain("TypeError");
      expect(out).toContain(
        `FAIL  /start/ answers 200: no answer from ${UNRESOLVABLE}/start/: ENOTFOUND`,
      );
      // redirects.json is empty, so three checks: the page, a missing one, the slash.
      expect(out.match(/^FAIL {2}/gm)).toHaveLength(3);
      // The upload went to the folder; an address not the site's records nothing.
      expect(
        await Bun.file(join(scratch, "uploaded/index.html")).exists(),
      ).toBe(true);
      expect(await Bun.file(join(home, "published.json")).text()).toBe(before);
    }, 60_000);
  });

  describe("deploy.ts --dry-run", () => {
    test("the plan for each host", () => {
      const cloudflare = plan("cloudflare", { dist });
      expect(cloudflare.files).toBe(
        readdirSync(dist, { recursive: true, withFileTypes: true }).filter(
          (e) => e.isFile(),
        ).length,
      );
      expect(cloudflare.url).toBe(SITE.url);
      expect(cloudflare.upload[0].command.slice(1)).toEqual([
        "deploy",
        "--config",
        "deploy/cloudflare/wrangler.jsonc",
        "--assets",
        dist,
      ]);
      const github = plan("github", { dist });
      expect(github.extras).toEqual({
        ".nojekyll": "",
        CNAME: `${new URL(SITE.url).host}\n`,
      });
      expect(github.upload.at(-1)?.command).toEqual([
        "git",
        "push",
        "--force",
        "origin",
        "<commit>:refs/heads/gh-pages",
      ]);
      const server = plan("server", { dist, target: "me@host:/srv/docs" });
      expect(server.upload[0].command).toEqual([
        "rsync",
        "--archive",
        "--compress",
        "--delete",
        `${dist}/`,
        "me@host:/srv/docs",
      ]);
      expect(() => plan("server", { dist })).toThrow("--target");
      expect(describePlan(server)).toContain(
        `rsync --archive --compress --delete ${dist}/ me@host:/srv/docs`,
      );
    });

    test("prints the plan, runs wrangler's own dry run, and uploads nothing", async () => {
      // Any request would go to a proxy that is not there.
      const nowhere = "http://127.0.0.1:9";
      const child = Bun.spawn(
        [
          "bun",
          "scripts/deploy.ts",
          "--to",
          "cloudflare",
          "--dry-run",
          "--dist",
          dist,
        ],
        {
          cwd: home,
          env: {
            ...Bun.env,
            HTTPS_PROXY: nowhere,
            HTTP_PROXY: nowhere,
            https_proxy: nowhere,
            http_proxy: nowhere,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const out = await new Response(child.stdout).text();
      expect(await child.exited).toBe(0);
      expect(out).toContain(
        `Deploy to cloudflare: ${plan("cloudflare", { dist }).files} files`,
      );
      expect(out).toContain(
        `deploy --config deploy/cloudflare/wrangler.jsonc --assets ${dist}`,
      );
      // wrangler reads the folder given, not the config's site/dist, which
      // may hold another build or none (#976).
      expect(out).toContain(`files from the assets directory ${dist}\n`);
      expect(out).toContain("--dry-run: exiting now.");
      expect(out).toContain(
        "Dry run: nothing was uploaded, and nothing was checked.",
      );
      // The extras for GitHub Pages are written only by a real deploy.
      expect(await Bun.file(join(dist, "CNAME")).exists()).toBe(false);
    }, 60_000);
  });

  describe("published.json after a deploy", () => {
    test("takes every page put live, and no moved one", async () => {
      const live = sitemapPages(built.get("sitemap.xml") as string);
      const pages = [...built.keys()]
        .filter((name) => name.endsWith("index.html"))
        .map((name) => `/${name.slice(0, -"index.html".length)}`)
        .filter((url) => url !== MOVED[0]);
      expect(live.toSorted()).toEqual(pages.toSorted());
      expect(live).toContain("/start/");
      expect(live).not.toContain(MOVED[0]);
      // The build passes with every live page recorded.
      expect(await audit(built, { production: true, published: live })).toEqual(
        [],
      );
    });

    test("keeps every address live before, once, in order", () => {
      expect(
        publishedAfter(
          ["/start/", "/security/old/"],
          ["/start/", "/", "/common/"],
        ),
      ).toEqual(["/", "/common/", "/security/old/", "/start/"]);
    });

    /** A site folder holding `published.json`, and a build whose sitemap lists `live`. */
    const setUp = async (before: string[], live: string[]) => {
      const folder = await mkdtemp(join(scratch, "published-"));
      await Bun.write(
        join(folder, "published.json"),
        `${JSON.stringify(before, null, 2)}\n`,
      );
      await Bun.write(
        join(folder, "dist/sitemap.xml"),
        live.map((url) => `<url><loc>${SITE.url}${url}</loc></url>`).join(""),
      );
      const runs: { command: string[]; cwd: string }[] = [];
      const options = {
        home: folder,
        repo: "/the/repo",
        dist: join(folder, "dist"),
        run: async (command: string[], cwd: string) => {
          runs.push({ command, cwd });
        },
      };
      const read = async () =>
        (await Bun.file(join(folder, "published.json")).json()) as string[];
      return { options, runs, read };
    };

    test("a deploy that puts a page live rebuilds the skill, and says to commit both", async () => {
      const { options, runs, read } = await setUp(["/"], ["/", "/ai-agents/"]);
      const lines = await recordPublished(options);
      expect(await read()).toEqual(["/", "/ai-agents/"]);
      expect(runs).toEqual([{ command: SKILL_BUILD, cwd: "/the/repo" }]);
      expect(lines.at(-1)).toBe(COMMIT_TOGETHER);
      expect(COMMIT_TOGETHER).toBe(
        "commit site/published.json and plugins/bunnery/skills/bunnery/references together",
      );
    });

    test("one that puts nothing new live touches neither", async () => {
      const { options, runs, read } = await setUp(["/", "/start/"], ["/"]);
      expect(await recordPublished(options)).toEqual([]);
      expect(runs).toEqual([]);
      expect(await read()).toEqual(["/", "/start/"]);
    });

    test("a skill build that fails stops the deploy with an error", async () => {
      const { options } = await setUp([], ["/"]);
      await expect(
        recordPublished({
          ...options,
          run: () =>
            Promise.reject(new Error("bun scripts/build-skill.ts failed")),
        }),
      ).rejects.toThrow("build-skill.ts failed");
    });

    test("the command it runs is the skill's own, and the skill is fresh now", async () => {
      expect(SKILL_BUILD.slice(1)).toEqual(["scripts/build-skill.ts"]);
      const check = Bun.spawnSync(["bun", ...SKILL_BUILD.slice(1), "--check"], {
        cwd: REPO,
        stdout: "pipe",
        stderr: "pipe",
      });
      // On a failure, its own words say which file is stale.
      expect(
        check.exitCode,
        `${check.stdout.toString()}${check.stderr.toString()}`,
      ).toBe(0);
    }, 60_000);
  });

  describe("the build", () => {
    test("never reads deploy/", () => {
      // The folder, not a page whose address starts with deploy-.
      const reads = (source: string) =>
        /["'`/]deploy(?:["'`/]|$)|\bdeploy\//m.test(source);
      expect(reads('"how-to/deploy-to-railway"')).toBe(false);
      expect(reads('join(home, "deploy")')).toBe(true);
      expect(reads("`deploy/cloudflare.ts`")).toBe(true);
      for (const name of readdirSync(join(home, "src")))
        if (/\.tsx?$/.test(name))
          expect(reads(readFileSync(join(home, "src", name), "utf8"))).toBe(
            false,
          );
      expect(reads(readFileSync(join(home, "scripts/build.ts"), "utf8"))).toBe(
        false,
      );
      // The negative control: a build that joined the folder in would be caught.
      expect(
        reads(`await Bun.file(join(home, "deploy", "serve.ts")).text()`),
      ).toBe(true);
    });
  });
});

describe("the audit's decode", () => {
  test("undoes each character reference once", () => {
    // How the highlighter writes an escaped answer: & as &#x26;.
    expect(decode("&#x26;lt;b&#x26;gt;")).toBe("&lt;b&gt;");
    expect(decode("&amp;lt; &#60; &lt;&quot;&gt;")).toBe('&lt; < <">');
    expect(decode("&nbsp; &copy;")).toBe("&nbsp; &copy;");
  });
});
