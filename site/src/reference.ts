/**
 * Reference pages, made from a package's README at build time
 * (docs/plans/docs-site/ §7). Nothing is copied: a section's
 * `content/<section>/reference.json` names, for each page, the README
 * headings it shows, and every build reads them again.
 *
 * - A heading brings its text and its sub-headings, down to the next heading
 *   of its level or above, or to a sub-heading another page names.
 * - Its links are fixed: one to a heading that another page shows goes to
 *   that page, and one to a file in the repository goes to GitHub.
 * - A named heading that is gone fails the build, and so does a section of a
 *   named README (a `##`, or deeper) that no page shows. The README's title
 *   and the text before its first `##` are its introduction, and no page's.
 * - A heading with no text of its own, only sub-headings ("## Feature
 *   guide", then "### BunRouter"), is a group: no page needs to show it, and
 *   a link to it goes to its first sub-heading. A page may still name it.
 * - An HTML anchor on a line of its own (`<a id="name"></a>`) is a place a
 *   link can name. Plain Markdown drops HTML, so the line goes, and a link to
 *   it goes to the heading of the section that held it.
 */
import { readdir } from "node:fs/promises";
import { join, posix } from "node:path";
import { slugger } from "./markdown";
import { SITE } from "./sections";

/** One page in a `reference.json`. */
export interface ReferenceEntry {
  /** Its address: `/<section>/reference/<topic>/`. */
  url: string;
  /** What someone would search for. */
  title: string;
  /** Its name in the menu. */
  navTitle: string;
  /** One or two sentences, for search engines. */
  description: string;
  /** The paragraph above the README's text: what the page covers, and the guide to read first. Markdown. */
  intro: string;
  /** The headings it shows, in order, as `<file from the repo's root>#<GitHub's anchor>`. */
  from: string[];
}

/** A reference page, ready to render as plain Markdown. */
export interface ReferencePage extends Omit<ReferenceEntry, "from"> {
  /** The README it shows, for "Edit this page". */
  source: string;
  /** Every file it reads, for its date. */
  files: string[];
  /** Its text: the intro, then the README's sections, with their links fixed. */
  markdown: string;
}

interface Heading {
  /** Its line, from 0. */
  line: number;
  level: number;
  text: string;
  /** GitHub's anchor for it, in the whole file. */
  anchor: string;
}

/** A README, split at its headings. */
interface Source {
  file: string;
  lines: string[];
  headings: Heading[];
  /** Its HTML anchors, `<a id="…"></a>` alone on a line. */
  anchors: { line: number; id: string }[];
}

/** An HTML anchor alone on a line, as GitHub keeps it. */
const HTML_ANCHOR = /^<a (?:id|name)="([^"]+)"><\/a>$/;

/** An ATX heading. A closing run of `#` is not read: no README here writes one. */
const HEADING = /^(#{1,6})[ \t](.+)$/;

/** A heading's text as a reader sees it, for its anchor. */
const plain = (text: string) =>
  text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "");

function parse(file: string, text: string): Source {
  const lines = text.split("\n");
  const headings: Heading[] = [];
  const anchors: Source["anchors"] = [];
  const anchor = slugger();
  let fence = "";
  lines.forEach((line, index) => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
      return;
    }
    if (marker) {
      fence = marker;
      return;
    }
    const id = HTML_ANCHOR.exec(line.trim())?.[1];
    if (id) anchors.push({ line: index, id });
    const found = HEADING.exec(line);
    if (found) {
      const [, hashes, words] = found;
      headings.push({
        line: index,
        level: hashes.length,
        text: words.trim(),
        anchor: anchor(plain(words)),
      });
    }
  });
  return { file, lines, headings, anchors };
}

/** The `reference.json` of every section that has one. */
async function readLists(content: string) {
  const lists: { section: string; entries: ReferenceEntry[] }[] = [];
  for (const entry of await readdir(content, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = Bun.file(join(content, entry.name, "reference.json"));
    if (await file.exists())
      lists.push({
        section: entry.name,
        entries: (await file.json()) as ReferenceEntry[],
      });
  }
  return lists;
}

/**
 * Every reference page of the site. `content` is the folder of pages, whose
 * `<section>/reference.json` lists them; `repo` is where their files are.
 */
export async function referencePages(
  content: string,
  repo: string,
): Promise<ReferencePage[]> {
  const lists = await readLists(content);
  const sources = new Map<string, Source>();
  /** The page that shows each heading, by `<file>#<anchor>`. */
  const owners = new Map<string, ReferenceEntry>();
  for (const { section, entries } of lists)
    for (const entry of entries) {
      const at = `content/${section}/reference.json: ${entry.url}`;
      if (!entry.url.startsWith(`/${section}/reference/`))
        throw new Error(`${at}: its address must start /${section}/reference/`);
      for (const key of ["title", "navTitle", "description", "intro"] as const)
        if (!entry[key]) throw new Error(`${at}: it has no ${key}`);
      if (entry.from.length === 0)
        throw new Error(`${at}: its from names no heading`);
      for (const from of entry.from) {
        const [file, anchor] = from.split("#");
        if (!sources.has(file)) {
          const text = Bun.file(join(repo, file));
          if (!(await text.exists()))
            throw new Error(`${at}: ${file} does not exist`);
          sources.set(file, parse(file, await text.text()));
        }
        const heading = sources
          .get(file)!
          .headings.find((one) => one.anchor === anchor);
        if (!heading || heading.level < 2)
          throw new Error(
            `${at}: ${file} has no section #${anchor}. Was its heading renamed?`,
          );
        const other = owners.get(from);
        if (other)
          throw new Error(`${at}: ${other.url} shows #${anchor} already`);
        owners.set(from, entry);
      }
    }

  /** Unnamed groups, by `<file>#<anchor>`: the heading a link to each goes to instead. */
  const groups = new Map<string, Heading>();
  /** Each section's lines, and the heading whose page shows them. */
  const parts: {
    source: Source;
    heading: Heading;
    owner: Heading;
    end: number;
  }[] = [];
  for (const source of sources.values()) {
    const open: Heading[] = [];
    source.headings.forEach((heading, index) => {
      while (open.length > 0 && open.at(-1)!.level >= heading.level) open.pop();
      open.push(heading);
      if (heading.level < 2) return;
      const owner = open.findLast((one) =>
        owners.has(`${source.file}#${one.anchor}`),
      );
      const next = source.headings[index + 1];
      if (!owner && isGroup(source, heading, next)) {
        groups.set(`${source.file}#${heading.anchor}`, next);
        return;
      }
      if (!owner)
        throw new Error(
          `${source.file}: no reference page shows its section "${heading.text}". Add #${heading.anchor} to a page's from in a reference.json`,
        );
      const end = source.headings[index + 1]?.line ?? source.lines.length;
      parts.push({ source, heading, owner, end });
    });
  }

  /** The sections each page shows, in its order, with their levels moved so the first is a `##`. */
  const shown = (entry: ReferenceEntry) =>
    entry.from.flatMap((from) => {
      const [file, anchor] = from.split("#");
      const mine = parts.filter(
        ({ source, owner }) => source.file === file && owner.anchor === anchor,
      );
      const shift = 2 - mine[0].owner.level;
      return mine.map((part) => ({
        ...part,
        level: Math.min(part.heading.level + shift, 6),
      }));
    });

  // Where each heading lands: its page's address and its id there.
  const landing = new Map<string, string>();
  for (const { entries } of lists)
    for (const entry of entries) {
      const id = slugger();
      for (const { source, heading, level } of shown(entry))
        // The renderer gives ids to h2 to h4 alone, in this order.
        if (level <= 4)
          landing.set(
            `${source.file}#${heading.anchor}`,
            `${entry.url}#${id(plain(heading.text))}`,
          );
    }

  // A link to an HTML anchor goes to the nearest heading above it that landed.
  for (const source of sources.values())
    for (const { line, id } of source.anchors) {
      const above = source.headings.filter((one) => one.line < line);
      const to = above
        .toReversed()
        .map((one) => landing.get(`${source.file}#${one.anchor}`))
        .find(Boolean);
      if (to) landing.set(`${source.file}#${id}`, to);
    }

  // A link to a group goes where its first sub-heading went. Deepest first,
  // so a group whose first sub-heading is a group follows it down.
  for (const [key, first] of [...groups].reverse()) {
    const file = key.split("#")[0];
    const to = landing.get(`${file}#${first.anchor}`);
    if (to) landing.set(key, to);
  }

  const pages: ReferencePage[] = [];
  for (const { entries } of lists)
    for (const entry of entries) {
      const files = [...new Set(entry.from.map((from) => from.split("#")[0]))];
      const body = shown(entry).flatMap(({ source, heading, level, end }) =>
        fixLinks(
          entry.url,
          source.file,
          [
            `${"#".repeat(level)} ${heading.text}`,
            ...source.lines
              .slice(heading.line + 1, end)
              .filter(
                (_line, index) =>
                  !source.anchors.some(
                    (one) => one.line === heading.line + 1 + index,
                  ),
              ),
          ],
          sources,
          landing,
        ),
      );
      pages.push({
        url: entry.url,
        title: entry.title,
        navTitle: entry.navTitle,
        description: entry.description,
        intro: entry.intro,
        source: files[0],
        files,
        markdown: `${entry.intro.trim()}\n\n${body.join("\n").trim()}\n`,
      });
    }
  return pages;
}

/** A heading with nothing of its own between it and its first sub-heading. */
function isGroup(source: Source, heading: Heading, next: Heading | undefined) {
  if (!next || next.level <= heading.level) return false;
  return source.lines
    .slice(heading.line + 1, next.line)
    .every((line) => line.trim() === "");
}

/**
 * Points a page's links where a reader of the site can follow them: a
 * heading another page shows, that page; a file in the repository, GitHub.
 */
function fixLinks(
  url: string,
  file: string,
  lines: string[],
  sources: ReadonlyMap<string, Source>,
  landing: ReadonlyMap<string, string>,
): string[] {
  // A link's text may wrap onto the next line, so each run of lines outside
  // a code fence is fixed whole.
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length > 0) out.push(...fix(run.join("\n")).split("\n"));
    run = [];
  };
  let fence = "";
  for (const line of lines) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
      out.push(line);
    } else if (marker) {
      flush();
      fence = marker;
      out.push(line);
    } else run.push(line);
  }
  flush();
  return out;

  function fix(block: string) {
    // A link's text is anything but "]", over lines but not a blank one.
    return block.replace(
      /(!?)\[((?:[^\]\n]|\n(?![ \t]*\n))*)\]\(([^)\s]+)\)/g,
      (link, picture: string, text: string, href: string) => {
        if (picture)
          throw new Error(
            `${url}: ${file} shows a picture, which reference pages cannot show yet`,
          );
        if (/^[a-z]+:/i.test(href)) return link;
        const [path, hash] = href.split("#") as [string, string?];
        const target = path
          ? posix.normalize(posix.join(posix.dirname(file), path))
          : file;
        if (target.startsWith(".."))
          throw new Error(`${url}: ${href} is outside the repository`);
        const landed = landing.get(`${target}#${hash}`);
        if (landed)
          return `[${text}](${landed.startsWith(`${url}#`) ? landed.slice(url.length) : landed})`;
        const known = sources.get(target);
        if (
          hash &&
          known &&
          !known.headings.some((h) => h.anchor === hash) &&
          !known.anchors.some((a) => a.id === hash)
        )
          throw new Error(
            `${url}: its link to ${href} names a heading ${target} does not have`,
          );
        return `[${text}](${SITE.repo}/blob/develop/${target}${hash ? `#${hash}` : ""})`;
      },
    );
  }
}
