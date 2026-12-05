/** Reference pages made from a README: what they show, their links, and the build failing when the two drift apart. */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReferenceEntry } from "../src/reference";
import { renderMarkdown } from "../src/markdown";
import { referencePages } from "../src/reference";
import { SITE } from "../src/sections";

const README = `# @example/pkg

What the package is. Not on any reference page.

## Lists

Lists, which need [Limits](#limits) and [the guide](../../docs/guide.md#start).
See [Limits](#limits-1), [a site](https://example.com) and [here](#lists).

\`\`\`ts
// [not a link](#nowhere)
## not a heading
\`\`\`

### Scopes

Scopes text.

## Limits

Limit text.

### Windows

Window text.

#### Units

Unit text.

## Limits

The second Limits.
`;

const made: string[] = [];
afterAll(async () => {
  for (const dir of made) await rm(dir, { recursive: true, force: true });
});

/** A repository with one README, and a site whose `security` section lists `entries`. */
async function site(entries: Partial<ReferenceEntry>[], readme = README) {
  const repo = await mkdtemp(join(tmpdir(), "reference-"));
  made.push(repo);
  await mkdir(join(repo, "site/content/security"), { recursive: true });
  await Bun.write(join(repo, "packages/pkg/README.md"), readme);
  const full = entries.map((entry, index) => ({
    url: `/security/reference/page-${index}/`,
    title: `Page ${index}`,
    navTitle: `Page ${index}`,
    description: `About page ${index}.`,
    intro: `The intro of page ${index}.`,
    from: [],
    ...entry,
  }));
  await Bun.write(
    join(repo, "site/content/security/reference.json"),
    JSON.stringify(full),
  );
  return () => referencePages(join(repo, "site/content"), repo);
}

const at = (anchor: string) => `packages/pkg/README.md#${anchor}`;
/** Every README section, on two pages. */
const BOTH = [
  { from: [at("lists")] },
  { from: [at("limits"), at("limits-1")] },
];

describe("reference pages", () => {
  test("show the intro, then each named section with its sub-sections", async () => {
    const [lists, limits] = await (await site(BOTH))();
    expect(
      lists.markdown.startsWith("The intro of page 0.\n\n## Lists\n"),
    ).toBe(true);
    expect(lists.markdown).toContain("### Scopes\n\nScopes text.");
    expect(lists.markdown).not.toContain("What the package is");
    expect(lists.markdown).not.toContain("Limit text");
    expect(limits.markdown).toContain("#### Units\n\nUnit text.");
    expect(limits.markdown).toContain("## Limits\n\nThe second Limits.");
    expect(limits.source).toBe("packages/pkg/README.md");
    expect(limits.files).toEqual(["packages/pkg/README.md"]);
  });

  test("a sub-section named by another page moves there, as a ##", async () => {
    const pages = await (
      await site([
        { from: [at("lists")] },
        { from: [at("limits"), at("limits-1")] },
        { from: [at("windows")] },
      ])
    )();
    expect(pages[1].markdown).not.toContain("Window text");
    expect(pages[2].markdown).toContain("## Windows\n\nWindow text.");
    expect(pages[2].markdown).toContain("### Units\n\nUnit text.");
  });

  test("fix links: another page's heading, this page's, a file, and leave the web and code alone", async () => {
    const [lists] = await (await site(BOTH))();
    // GitHub numbers a repeated heading; the page that shows it numbers its own.
    expect(lists.markdown).toContain(
      "[Limits](/security/reference/page-1/#limits)",
    );
    expect(lists.markdown).toContain(
      "[Limits](/security/reference/page-1/#limits-1)",
    );
    expect(lists.markdown).toContain("[here](#lists)");
    expect(lists.markdown).toContain(
      `[the guide](${SITE.repo}/blob/develop/docs/guide.md#start)`,
    );
    expect(lists.markdown).toContain("[a site](https://example.com)");
    expect(lists.markdown).toContain("// [not a link](#nowhere)");
    expect(lists.markdown).toContain("\n## not a heading\n");
  });

  test("a heading that is gone fails the build", async () => {
    const build = await site([
      { from: [at("lists"), at("rate-limits")] },
      { from: [at("limits"), at("limits-1")] },
    ]);
    await expect(build()).rejects.toThrow(
      "has no section #rate-limits. Was its heading renamed?",
    );
  });

  test("a section no page shows fails the build", async () => {
    const build = await site([
      { from: [at("lists")] },
      { from: [at("limits")] },
    ]);
    await expect(build()).rejects.toThrow(
      'no reference page shows its section "Limits". Add #limits-1',
    );
  });

  test("the README's title is no page's", async () => {
    const build = await site([...BOTH, { from: [at("examplepkg")] }]);
    await expect(build()).rejects.toThrow("has no section #examplepkg");
  });

  test("a section on two pages fails the build", async () => {
    const build = await site([...BOTH, { from: [at("lists")] }]);
    await expect(build()).rejects.toThrow(
      "/security/reference/page-0/ shows #lists",
    );
  });

  test("a heading with no text of its own is a group: no page needs it, and a link to it goes to its first sub-heading", async () => {
    const readme = `# @example/pkg

## Guide

### Lists

Lists text. See [the guide](#guide).

### Limits

Limit text.

## Licence

MIT.
`;
    const pages = await (
      await site(
        [{ from: [at("lists"), at("limits")] }, { from: [at("licence")] }],
        readme,
      )
    )();
    expect(pages[0].markdown).not.toContain("## Guide");
    expect(pages[0].markdown).toContain(
      "## Lists\n\nLists text. See [the guide](#lists).",
    );
    // A heading with text of its own is no group: it still needs a page.
    const build = await site(
      [{ from: [at("lists"), at("limits")] }, { from: [at("licence")] }],
      readme.replace("## Guide\n", "## Guide\n\nAn introduction.\n"),
    );
    await expect(build()).rejects.toThrow(
      'no reference page shows its section "Guide"',
    );
  });

  test("an anchor is GitHub's, trailing hyphen and all", async () => {
    const readme =
      '# x\n\n## A target: `{ kind: "box" }`\n\nBox text.\n\n## Links\n\nSee [it](#a-target--kind-box-).\n';
    const [page] = await (
      await site([{ from: [at("a-target--kind-box-"), at("links")] }], readme)
    )();
    expect(page.markdown).toContain("See [it](#a-target--kind-box-).");
  });

  test("an HTML anchor: its line goes, and a link to it goes to its section's heading", async () => {
    const readme = [
      "# x",
      "## Lists",
      "### Scopes",
      "Scope text.",
      '<a id="several"></a>',
      "Several text.",
      "```html",
      '<a id="kept"></a>',
      "```",
      "## Links",
      "See [several](#several).",
      "",
    ].join("\n\n");
    const [lists, links] = await (
      await site([{ from: [at("lists")] }, { from: [at("links")] }], readme)
    )();
    expect(lists.markdown).not.toContain('<a id="several">');
    expect(lists.markdown).toContain('<a id="kept"></a>');
    expect(links.markdown).toContain(
      "See [several](/security/reference/page-0/#scopes).",
    );
  });

  test("a link whose text wraps onto the next line is fixed too", async () => {
    const [lists] = await (
      await site(
        BOTH,
        README.replace("[Limits](#limits)", "[the\nLimits](#limits)"),
      )
    )();
    expect(lists.markdown).toContain(
      "[the\nLimits](/security/reference/page-1/#limits)",
    );
  });

  test("a page may still name a group", async () => {
    const readme = "# x\n\n## Guide\n\n### Lists\n\nLists text.\n";
    const [page] = await (await site([{ from: [at("guide")] }], readme))();
    expect(page.markdown).toContain("## Guide\n\n### Lists\n\nLists text.");
  });

  test("a link to a heading the README lacks fails the build", async () => {
    const build = await site(BOTH, README.replace("(#lists)", "(#listz)"));
    await expect(build()).rejects.toThrow("its link to #listz names a heading");
  });

  test("an address outside its section's reference/ fails the build", async () => {
    const build = await site([
      { ...BOTH[0], url: "/security/lists/" },
      BOTH[1],
    ]);
    await expect(build()).rejects.toThrow("must start /security/reference/");
  });

  test("every README with reference pages is shown whole, each section on one page", async () => {
    const pages = await referencePages(
      join(import.meta.dir, "../content"),
      join(import.meta.dir, "../.."),
    );
    const readmes = new Set(pages.map(({ source }) => source));
    expect(readmes.size).toBeGreaterThan(1);
    for (const readme of readmes) {
      const lines = (
        await Bun.file(join(import.meta.dir, "../..", readme)).text()
      )
        .replace(/```[\s\S]*?```/g, "")
        .split("\n");
      const shown = pages
        .filter(({ source }) => source === readme)
        .flatMap(({ markdown }) =>
          markdown.replace(/```[\s\S]*?```/g, "").match(/^#{2,6} .*$/gm),
        )
        .map((line) => line!.replace(/^#+ /, ""));
      // A group, a heading with nothing before its first sub-heading, needs
      // no page, but may have one.
      const sections = lines.filter((line, index) => {
        if (!/^#{2,6} /.test(line)) return false;
        const level = /^#+/.exec(line)![0].length;
        const next = lines.findIndex(
          (one, at) => at > index && /^#{1,6} /.test(one),
        );
        const group =
          next > 0 &&
          /^#+/.exec(lines[next])![0].length > level &&
          lines.slice(index + 1, next).every((one) => one.trim() === "");
        return !group || shown.includes(line.replace(/^#+ /, ""));
      });
      expect({
        readme,
        headings: shown.toSorted(),
      }).toEqual({
        readme,
        headings: sections.map((line) => line.replace(/^#+ /, "")).sort(),
      });
    }
  });

  test("render as plain Markdown, where < and { are text", async () => {
    const text = "Refused when a < b, for { id }.";
    await expect(renderMarkdown(text)).rejects.toThrow();
    const { html } = await renderMarkdown(text, new Set(), "md");
    expect(html).toBe("<p>Refused when a &lt; b, for { id }.</p>");
  });
});
