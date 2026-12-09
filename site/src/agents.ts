/**
 * Each package's "AI agents" page, made at build time from the bunnery agent
 * skill in `plugins/bunnery/skills/bunnery/`, so the site and the skill
 * cannot drift apart: the pitfalls a page lists are the `## Pitfalls`
 * section of the package's `references/<package>.md`, read again on every
 * build, and the build fails when that section or the file is gone.
 */
import { join } from "node:path";
import type { Section } from "./sections";
import { SITE } from "./sections";

/** The skill's folder, from the repository's root. */
export const SKILL_DIR = "plugins/bunnery/skills/bunnery";

/** The address of a package's page, after `/<slug>/`. */
export const AGENTS_PAGE = "ai-agents";

/** A package's "AI agents" page, ready to render as plain Markdown. */
export interface AgentsPage {
  url: string;
  title: string;
  navTitle: string;
  description: string;
  /** The skill's file it shows, for "Edit this page". */
  source: string;
  /** Every file it reads, for its date. */
  files: string[];
  markdown: string;
}

/** The lines of one `##` section of a Markdown file, without its heading, or `undefined` when it has none. */
export function sectionOf(text: string, heading: string): string | undefined {
  const lines = text.split("\n");
  let fence = false;
  let start = -1;
  for (const [index, line] of lines.entries()) {
    if (/^ {0,3}(?:`{3,}|~{3,})/.test(line)) fence = !fence;
    if (fence) continue;
    if (start === -1 && line === `## ${heading}`) start = index + 1;
    else if (start !== -1 && /^#{1,2} /.test(line))
      return lines.slice(start, index).join("\n").trim();
  }
  return start === -1 ? undefined : lines.slice(start).join("\n").trim();
}

/** The bold names of the skill's top pitfalls (SKILL.md's `## Pitfalls that cost the most`), in order. */
export function topPitfalls(skill: string): string[] {
  const list = sectionOf(skill, "Pitfalls that cost the most");
  if (!list)
    throw new Error(
      `${SKILL_DIR}/SKILL.md has no "## Pitfalls that cost the most" section`,
    );
  return [...list.matchAll(/^\d+\. \*\*(.+?)\*\*/gm)].map(([, name]) => name);
}

/**
 * The general page's check list must name the skill's top pitfalls, in the
 * skill's order, each in bold: what it names that the skill does not, or
 * the other way round, comes back as a problem.
 */
export function checkTopPitfalls(page: string, skill: string): string[] {
  const want = topPitfalls(skill);
  const list = sectionOf(page, "Check what the agent wrote") ?? "";
  const have = [...list.matchAll(/^\d+\. \*\*(.+?)\*\*/gm)].map(
    ([, name]) => name,
  );
  return want.join("\n") === have.join("\n")
    ? []
    : [
        `its "Check what the agent wrote" list names ${JSON.stringify(have)}, and the skill's top pitfalls are ${JSON.stringify(want)}`,
      ];
}

/** Every package's "AI agents" page. `repo` is where the skill is. */
export async function agentsPages(
  sections: Section[],
  repo: string,
): Promise<AgentsPage[]> {
  const pages: AgentsPage[] = [];
  for (const section of sections) {
    if (!section.menu.some(({ pages: names }) => names.includes(AGENTS_PAGE)))
      continue;
    const source = `${SKILL_DIR}/references/${section.slug}.md`;
    const file = Bun.file(join(repo, source));
    if (!(await file.exists()))
      throw new Error(
        `/${section.slug}/${AGENTS_PAGE}/: ${source} does not exist. The page shows its pitfalls`,
      );
    const text = await file.text();
    const pitfalls = sectionOf(text, "Pitfalls");
    if (!pitfalls)
      throw new Error(
        `/${section.slug}/${AGENTS_PAGE}/: ${source} has no "## Pitfalls" section`,
      );
    const examples = [...text.matchAll(/^### Example: (.+)$/gm)].map(
      ([, title]) => title,
    );
    const folder = `${SITE.url}/${section.slug}`;
    const name = section.package;
    pages.push({
      url: `/${section.slug}/${AGENTS_PAGE}/`,
      title: `Build with ${name} using an AI agent`,
      navTitle: "AI agents",
      description: `Give an AI coding agent what it needs to write ${name} code: the bunnery skill, the package's docs as one Markdown file, and what to check after.`,
      source,
      files: [source],
      markdown: `An AI coding agent writes better ${name} code when it has read how the package works. Give it the bunnery skill, or the documentation below, and check its code against the list at the end. [Build with bunnery using an AI coding agent](/ai-agents/) explains how to install the skill.

## Give your agent the documentation

- [${section.slug}/llms.txt](${folder}/llms.txt) lists every ${name} page, each as a link to its Markdown copy.
- [${section.slug}/llms-full.txt](${folder}/llms-full.txt) holds all of those pages in one file, for an agent that reads a whole package at once.
- Every page has a **Copy page as Markdown** button under its heading, for pasting one page into a chat.

## What the skill covers

The skill's \`references/${section.slug}.md\` file is about ${name} alone. It explains how the package works, ${
        examples.length === 1
          ? `with one worked example: ${examples[0]}`
          : `with ${examples.length} worked examples: ${examples.join("; ")}`
      }. It lists the pitfalls below, how to test, the install steps and every name each entry exports, and links to every page of this section.

## Check what the agent wrote

These are the skill's own pitfalls for ${name}, the mistakes agents make most. ${pitfalls}
`,
    });
  }
  return pages;
}
