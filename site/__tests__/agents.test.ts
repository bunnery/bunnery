/** The "AI agents" pages: what they show comes from the agent skill, so the two cannot drift apart. */
import { afterAll, describe, expect, test } from "bun:test";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AGENTS_PAGE,
  agentsPages,
  checkTopPitfalls,
  sectionOf,
  SKILL_DIR,
  topPitfalls,
} from "../src/agents";
import { REPO } from "../src/pages";
import { sections } from "../src/sections";

const skill = (file: string) => Bun.file(join(REPO, SKILL_DIR, file)).text();
const general = () => Bun.file(join(REPO, "site/content/ai-agents.mdx")).text();

const made: string[] = [];
afterAll(async () => {
  for (const folder of made) await rm(folder, { recursive: true, force: true });
});

describe("a package's AI agents page", () => {
  test("every package has one, in its menu", () => {
    for (const section of sections)
      expect(
        section.menu.flatMap(({ pages }) => pages),
        section.slug,
      ).toContain(AGENTS_PAGE);
  });

  test("lists the skill's own pitfalls for the package, word for word", async () => {
    const pages = await agentsPages(sections, REPO);
    expect(pages).toHaveLength(sections.length);
    for (const page of pages) {
      const slug = page.url.split("/")[1];
      const pitfalls = sectionOf(
        await skill(`references/${slug}.md`),
        "Pitfalls",
      )!;
      expect(pitfalls.length).toBeGreaterThan(100);
      expect(sectionOf(page.markdown, "Check what the agent wrote")).toEndWith(
        pitfalls,
      );
      expect(page.markdown).toContain(
        `(https://bunnery.kingsleyweb.net/${slug}/llms-full.txt)`,
      );
    }
  });

  test("the build stops when the skill loses a package's pitfalls", async () => {
    const repo = await mkdtemp(join(tmpdir(), "agents-"));
    made.push(repo);
    await cp(join(REPO, SKILL_DIR), join(repo, SKILL_DIR), { recursive: true });
    const file = join(repo, SKILL_DIR, "references/cache.md");
    await writeFile(
      file,
      (await Bun.file(file).text()).replace("## Pitfalls", "## Mistakes"),
    );
    await expect(agentsPages(sections, repo)).rejects.toThrow(
      'references/cache.md has no "## Pitfalls" section',
    );
    await rm(file);
    await expect(agentsPages(sections, repo)).rejects.toThrow(
      "references/cache.md does not exist",
    );
  });
});

describe("the general page's check list", () => {
  test("names the skill's top pitfalls, in its order", async () => {
    const top = topPitfalls(await skill("SKILL.md"));
    expect(top.length).toBeGreaterThan(4);
    expect(checkTopPitfalls(await general(), await skill("SKILL.md"))).toEqual(
      [],
    );
  });

  test("one renamed, dropped or moved is a problem", async () => {
    const page = await general();
    const named = await skill("SKILL.md");
    const [first, second] = topPitfalls(named);
    for (const broken of [
      page.replace(`**${first}**`, "**Types lost.**"),
      page.replace(/^1\. .*\n/m, ""),
      page
        .replace(`**${first}**`, "**SWAP**")
        .replace(`**${second}**`, `**${first}**`)
        .replace("**SWAP**", `**${second}**`),
    ])
      expect(checkTopPitfalls(broken, named)).toHaveLength(1);
  });

  test("a section is read up to the next heading of its level, fences aside", () => {
    const text =
      "## A\none\n```md\n## not a heading\n```\n### B\ntwo\n## C\nthree";
    expect(sectionOf(text, "A")).toBe(
      "one\n```md\n## not a heading\n```\n### B\ntwo",
    );
    expect(sectionOf(text, "C")).toBe("three");
    expect(sectionOf(text, "D")).toBeUndefined();
  });
});
