/**
 * What every page is held to beyond being well formed: a title that is a
 * search, a description long enough to be shown whole, no two pages competing
 * for one search, a way on from every guide, and code that sits in the
 * section of its package. Pages that fell short when a rule arrived are listed
 * in `known.ts`; those lists only shrink.
 */
import { KNOWN } from "./known";
import { SITE, sections } from "./sections";

/** What the rules read about one page. */
export interface PageRecord {
  url: string;
  /** Its own title, without the site's name after it. */
  title: string;
  description: string;
  /** Its name in the menu, for a page under a section's own. */
  navTitle?: string;
  /** Its Markdown copy, which holds everything the writer wrote. */
  copy?: string;
}

/** The shortest description any page may have. */
export const DESCRIPTION_FLOOR = 120;
/** The shortest description a page off `KNOWN.shortDescriptions` may have. */
export const DESCRIPTION_TARGET = 140;
/** The shortest title, before the site's name is added. */
export const TITLE_FLOOR = 25;
/** The most of a description's words that may be its title's, in order. */
export const PADDED_SHARE = 0.7;
/** The menu group whose pages use several packages, and link to each. */
export const WITH_OTHERS = "With other packages";

/** Words a search leaves out, and the words every page here would share. */
const QUIET_WORDS = new Set([
  "a",
  "an",
  "the",
  "in",
  "on",
  "with",
  "bun",
  "bunnery",
]);

/** A text's words, in order, in lower case. */
const wordsOf = (text: string) =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** How many of `a`'s words appear in `b` in the same order. */
function inOrder(a: string[], b: string[]): number {
  const row = Array.from({ length: b.length + 1 }, () => 0);
  for (const word of a) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = word === b[j - 1] ? diagonal + 1 : Math.max(row[j], row[j - 1]);
      diagonal = above;
    }
  }
  return row[b.length];
}

/**
 * Whether a description is its title with a few words added: more than
 * {@link PADDED_SHARE} of the description's words are the title's, in order.
 */
export function isPadded(title: string, description: string): boolean {
  const said = wordsOf(description);
  if (said.length === 0) return false;
  return inOrder(wordsOf(title), said) / said.length > PADDED_SHARE;
}

/**
 * A title's search words: its words with the package's name, the site's
 * name, "in Bun", "on Bun", "with", "a" and "the" taken out, sorted.
 */
export const searchWords = (title: string) =>
  [
    ...new Set(
      wordsOf(title.replace(/@bunnery\/[\w-]+/g, " ")).filter(
        (word) => !QUIET_WORDS.has(word),
      ),
    ),
  ]
    .sort()
    .join(" ");

/** The packages a title names, such as `@bunnery/jobs`, sorted. */
const packagesNamed = (title: string) =>
  [...new Set(title.match(/@bunnery\/[\w-]+/g) ?? [])].sort().join(" ");

/** The section an address is in, if any. */
const sectionOf = (url: string) =>
  sections.find(({ slug }) => url.startsWith(`/${slug}/`));

/** The menu group a page sits in. */
function groupOf(url: string): string | undefined {
  const section = sectionOf(url);
  const name = url.slice(`/${section?.slug}/`.length, -1);
  return section?.menu.find(({ pages }) => pages.includes(name))?.title;
}

/** A guide: a written page in a section, not its own page, its mistakes, its reference or its page for AI agents. */
export const isGuide = (url: string) => {
  const section = sectionOf(url);
  return (
    section !== undefined &&
    url !== `/${section.slug}/` &&
    !/\/(?:mistakes|reference\/.*|ai-agents)\/$/.test(url)
  );
};

/** A Markdown text split into its prose and the code of its fenced blocks. */
function split(markdown: string) {
  const prose: string[] = [];
  const code: string[] = [];
  let fence: string | undefined;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("```")) {
      fence = fence === undefined ? line.slice(3).split(/\s/)[0] : undefined;
      continue;
    }
    if (fence === undefined) prose.push(line);
    else if (/^(?:ts|tsx|js|jsx|mts|mjs|typescript|javascript)$/.test(fence))
      code.push(line);
  }
  return { prose: prose.join("\n"), code: code.join("\n") };
}

/** The packages a page's code imports, such as `@bunnery/jobs`. */
export const importsOf = (copy: string) =>
  new Set(
    [
      ...split(copy).code.matchAll(
        /(?:from|import\(?|require\()\s*["'](@bunnery\/[\w-]+)/g,
      ),
    ].map(([, name]) => name),
  );

/** The sections a page's text links to, by slug. */
const linkedSections = (copy: string) =>
  new Set(
    [...split(copy).prose.matchAll(/\]\(([^)\s]+)\)/g)].flatMap(([, href]) => {
      const path = href.replace(SITE.url, "");
      const section = sectionOf(path);
      return section ? [section.slug] : [];
    }),
  );

/** Whether a page's `## Next` holds a link. */
function hasNext(copy: string): boolean {
  const { prose } = split(copy);
  const at = prose.search(/^## Next$/m);
  if (at < 0) return false;
  const after = prose.slice(at + "## Next".length);
  const end = after.search(/^#{1,2} /m);
  return /\]\([^)]+\)/.test(end < 0 ? after : after.slice(0, end));
}

/** A rule: its list in `known.ts`, and what it finds on one page, if anything. */
interface Rule {
  list: keyof typeof KNOWN;
  find: (page: PageRecord) => string | undefined;
}

const RULES: Rule[] = [
  {
    list: "shortDescriptions",
    find: ({ description }) =>
      description.length < DESCRIPTION_TARGET
        ? `its description has ${description.length} letters; write ${DESCRIPTION_TARGET} to 160`
        : undefined,
  },
  {
    list: "shortTitles",
    find: ({ title }) =>
      title.length < TITLE_FLOOR
        ? `its title has ${title.length} letters; a search needs at least ${TITLE_FLOOR}`
        : undefined,
  },
  {
    list: "paddedDescriptions",
    find: ({ title, description }) =>
      isPadded(title, description)
        ? "its description is its title with a few words added: say what the title cannot"
        : undefined,
  },
  {
    list: "guidesWithoutNext",
    find: ({ url, copy }) =>
      isGuide(url) && copy !== undefined && !hasNext(copy)
        ? "it is a guide with no ## Next and a link under it"
        : undefined,
  },
  {
    list: "unlinkedPackages",
    find: ({ url, copy }) => {
      if (copy === undefined || groupOf(url) !== WITH_OTHERS) return;
      const linked = linkedSections(copy);
      const own = sectionOf(url)!;
      const missing = [...importsOf(copy)].filter((name) => {
        const section = sections.find((one) => one.package === name);
        return section && section !== own && !linked.has(section.slug);
      });
      return missing.length > 0
        ? `its code imports ${missing.join(", ")}, and its text links to no page of ${missing.length > 1 ? "them" : "it"}`
        : undefined;
    },
  },
  {
    list: "codeOutsideItsSection",
    find: ({ url, copy }) => {
      if (copy === undefined || !isGuide(url) || groupOf(url) === WITH_OTHERS)
        return;
      const imports = importsOf(copy);
      const own = sectionOf(url)!;
      return imports.size > 0 && !imports.has(own.package)
        ? `its code imports ${[...imports].join(", ")} and not ${own.package}: move it to the section of its package, or to "${WITH_OTHERS}"`
        : undefined;
    },
  },
];

/** Every problem the rules find, with the stale lines of their lists. */
export function standardsProblems(records: PageRecord[]): string[] {
  const problems: string[] = [];
  const urls = new Set(records.map(({ url }) => url));
  for (const { list, find } of RULES) {
    const known = new Set<string>(KNOWN[list]);
    for (const page of records) {
      const problem = find(page);
      if (problem && !known.has(page.url))
        problems.push(`${page.url}: ${problem}`);
      if (!problem && known.has(page.url))
        problems.push(
          `${page.url}: it passes now. Delete its line from KNOWN.${list} in src/known.ts`,
        );
    }
    for (const url of known)
      if (!urls.has(url))
        problems.push(
          `${url}: it is not a page. Delete its line from KNOWN.${list} in src/known.ts`,
        );
  }
  for (const page of records)
    if (page.description.length < DESCRIPTION_FLOOR)
      problems.push(
        `${page.url}: its description has ${page.description.length} letters; no page may have under ${DESCRIPTION_FLOOR}`,
      );

  // Two menu entries reading the same, in one section. A reference page
  // may share its guide's name: it sits under "Reference", named for it.
  const named = new Map<string, string>();
  for (const { url, navTitle } of records) {
    const section = sectionOf(url);
    if (!section || !navTitle) continue;
    const shelf = url.includes("/reference/") ? "reference" : "guides";
    const key = `${section.slug} ${shelf} ${navTitle.toLowerCase()}`;
    const other = named.get(key);
    if (other)
      problems.push(
        `${url}: its menu name "${navTitle}" is also ${other}'s. Give one another navTitle`,
      );
    else named.set(key, url);
  }

  // Two titles with the same search words compete for one search, unless
  // each names a different package: "Fix @bunnery/sql errors" and "Fix
  // @bunnery/client errors" answer two searches.
  const searches = new Map<string, { url: string; named: string }[]>();
  const pairs = new Set(KNOWN.sameSearch);
  const seen = new Set<string>();
  for (const { url, title } of records) {
    const key = searchWords(title);
    if (!key) continue;
    const named = packagesNamed(title);
    const before = searches.get(key) ?? [];
    for (const other of before) {
      if (named && other.named && named !== other.named) continue;
      const pair = [other.url, url].sort().join(" ");
      seen.add(pair);
      if (!pairs.has(pair))
        problems.push(
          `${url}: its title has the same search words as ${other.url}'s (${key}). Give one another angle`,
        );
    }
    searches.set(key, [...before, { url, named }]);
  }
  for (const pair of pairs)
    if (!seen.has(pair))
      problems.push(
        `${pair}: these titles no longer share their search words. Delete the line from KNOWN.sameSearch in src/known.ts`,
      );
  return problems;
}
