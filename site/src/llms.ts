/**
 * The files AI assistants read, following the llms.txt convention
 * (https://llmstxt.org): `/llms.txt` lists every page's Markdown copy, and
 * `/llms-full.txt` holds them all in one file. Each package has the same two
 * files in its own folder, such as `/common/llms.txt`.
 */
import type { Files } from "./build";
import type { Page } from "./layout";
import type { Section } from "./sections";
import { SITE, sections } from "./sections";

/** The address of a page's Markdown copy: `/index.md` for the home page, `/common/routing.md` for `/common/routing/`. */
export const markdownAddress = (url: string) =>
  url === "/" ? "/index.md" : `${url.slice(0, -1)}.md`;

/** A heading and the pages under it, in the order a reader meets them. */
export interface Group {
  title: string;
  pages: Page[];
}

/** One package's pages with a Markdown copy, by its menu: its own page first, then each menu group, then any page the menu leaves out. */
export function sectionGroups(
  section: Section,
  pages: ReadonlyMap<string, Page>,
): Group[] {
  const copied = (page?: Page): page is Page => Boolean(page?.markdown);
  const own = pages.get(`/${section.slug}/`);
  const groups: Group[] = copied(own)
    ? [{ title: "Overview", pages: [own] }]
    : [];
  const listed = new Set([`/${section.slug}/`]);
  for (const { title, pages: names } of section.menu) {
    const found = names
      .map((name) => pages.get(`/${section.slug}/${name}/`))
      .filter(copied);
    for (const page of found) listed.add(page.url);
    if (found.length > 0) groups.push({ title, pages: found });
  }
  const rest = [...pages.values()].filter(
    (page) => page.section === section && copied(page) && !listed.has(page.url),
  );
  if (rest.length > 0) groups.push({ title: "More", pages: rest });
  return groups;
}

/** The site's own pages, outside every package: the home page first. */
export const topPages = (pages: ReadonlyMap<string, Page>) =>
  [...pages.values()]
    .filter((page) => !page.section && page.markdown)
    .sort((a, b) =>
      a.url === "/" ? -1 : b.url === "/" ? 1 : a.url < b.url ? -1 : 1,
    );

/** Every page with a Markdown copy, in reading order: the site's own pages, then each package as its menu runs. */
export const readingOrder = (pages: ReadonlyMap<string, Page>) => [
  ...topPages(pages),
  ...sections.flatMap((section) =>
    sectionGroups(section, pages).flatMap((group) => group.pages),
  ),
];

const link = (page: Page) =>
  `- [${page.title}](${SITE.url}${page.markdown}): ${page.description}\n`;
const list = (groups: Group[]) =>
  groups
    .map(({ title, pages }) => `## ${title}\n\n${pages.map(link).join("")}`)
    .join("\n");

/** One page in a full file: its title and address, then its Markdown copy without the copy's own heading. */
function fullPage(page: Page, files: Files): string {
  const copy = files.get(page.markdown!.slice(1));
  if (typeof copy !== "string")
    throw new Error(`${page.url}: its Markdown copy is missing`);
  const body = copy.replace(/^# .*\n+/, "").trim();
  return `# ${page.title}\n\nURL: ${SITE.url}${page.url}\n\n${body}\n`;
}

const full = (intro: string, pages: Page[], files: Files) =>
  `${intro}\n\n${pages.map((page) => fullPage(page, files)).join("\n---\n\n")}`;

/** The folder of a package's files, such as `common/`. */
export const sectionFolder = (section: Section) => `${section.slug}/`;

/**
 * `llms.txt` and `llms-full.txt` for the site and for each package with
 * pages. Built from the Markdown copies already in `files`, which must hold
 * every page's copy.
 */
export function llmsFiles(
  pages: ReadonlyMap<string, Page>,
  files: Files,
): Map<string, string> {
  const made = new Map<string, string>();
  const home = pages.get("/");
  const withPages = sections
    .map((section) => ({ section, groups: sectionGroups(section, pages) }))
    .filter(({ groups }) => groups.length > 0);

  const packages = withPages
    .map(({ section, groups }) => {
      const folder = `${SITE.url}/${sectionFolder(section)}`;
      return `## ${section.package}\n\n${section.about} [Its pages in one file](${folder}llms-full.txt); [its own list](${folder}llms.txt).\n\n${groups
        .flatMap((group) => group.pages)
        .map(link)
        .join("")}`;
    })
    .join("\n");
  made.set(
    "llms.txt",
    `# ${SITE.name}\n\n> ${home?.description}\n\nEach link below goes to a page's Markdown copy. [llms-full.txt](${SITE.url}/llms-full.txt) holds every page in one file, and each package has its own llms.txt and llms-full.txt, linked under its heading.\n\n## Start\n\n${topPages(
      pages,
    )
      .map(link)
      .join("")}\n${packages}`,
  );
  made.set(
    "llms-full.txt",
    full(
      `# ${SITE.name}\n\n> ${home?.description}\n\nEvery page of the bunnery guides at ${SITE.url}, in the order of the site's menus. Each page starts with its title and its address.`,
      readingOrder(pages),
      files,
    ),
  );
  for (const { section, groups } of withPages) {
    const folder = sectionFolder(section);
    made.set(
      `${folder}llms.txt`,
      `# ${section.package}\n\n> ${section.about}\n\nEach link below goes to a page's Markdown copy. [llms-full.txt](${SITE.url}/${folder}llms-full.txt) holds them all in one file, and [the site's llms.txt](${SITE.url}/llms.txt) lists every package.\n\n${list(groups)}`,
    );
    made.set(
      `${folder}llms-full.txt`,
      full(
        `# ${section.package}\n\n> ${section.about}\n\nEvery page of the ${section.package} guides at ${SITE.url}/${folder}, in the order of its menu. Each page starts with its title and its address.`,
        groups.flatMap((group) => group.pages),
        files,
      ),
    );
  }
  return made;
}
