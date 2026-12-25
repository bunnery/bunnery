/**
 * Where the apps' stylesheets are imported (bunnery/bunnery#1225). The
 * host-React embeds (`./jobs/embed`, `./security/embed`, `./idle/embed`)
 * are the apps as source for a host's bundler, and must bring no stylesheet
 * to the host's page: a host links the scoped `mount.css` instead, which the
 * build makes from each page entry's stylesheets. So a stylesheet is
 * imported by a page entry (`app/<ui>/main.tsx`), the idle mount (a UI with
 * no page) or the `./docs/embed` barrel (whose hosts have always got the
 * screens' stylesheets from it), and by no other module. And so that
 * nothing goes unstyled, every stylesheet under a UI's own `app/<ui>/` is
 * imported by its page entry, and every one of the kit's by some entry.
 *
 * Negative controls run the same checks over planted file sets.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "bun:test";

const ROOT = resolve(import.meta.dir, "..");
const APP = join(ROOT, "app");

/** The modules that may import a stylesheet, relative to the package. */
const STYLE_ENTRIES = new Set([
  "app/jobs/main.tsx",
  "app/security/main.tsx",
  "app/docs/main.tsx",
  "app/auth/main.tsx",
  "app/docs/embed.ts",
  "app/idle/mount.tsx",
]);

/** Which entry imports every stylesheet under a UI's own directory. */
const OWNERS: Record<string, string> = {
  "app/jobs/": "app/jobs/main.tsx",
  "app/security/": "app/security/main.tsx",
  "app/docs/": "app/docs/main.tsx",
  "app/auth/": "app/auth/main.tsx",
  "app/idle/": "app/idle/mount.tsx",
};

/** A source module's text, by its path relative to the package. */
type Sources = Map<string, string>;

/** Every file under `dir`, relative to the package. */
function filesUnder(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(path));
    else found.push(relative(ROOT, path));
  }
  return found;
}

/** The stylesheets `text` (the module at `file`) imports, relative to the package. */
function stylesheetsOf(file: string, text: string): string[] {
  return [...text.matchAll(/^\s*import\s+["']([^"']+\.css)["'];?/gm)].map(
    ([, specifier]) =>
      relative(ROOT, resolve(dirname(join(ROOT, file)), specifier!)),
  );
}

/** What is wrong with where `sources` import `stylesheets`; empty when nothing is. */
function problems(sources: Sources, stylesheets: readonly string[]): string[] {
  const found: string[] = [];
  const imported = new Map<string, Set<string>>();
  for (const [file, text] of sources) {
    for (const sheet of stylesheetsOf(file, text)) {
      if (!STYLE_ENTRIES.has(file)) found.push(`${file} imports ${sheet}`);
      const by = imported.get(sheet) ?? new Set<string>();
      by.add(file);
      imported.set(sheet, by);
    }
  }
  for (const sheet of stylesheets) {
    const by = imported.get(sheet) ?? new Set<string>();
    const owner = Object.entries(OWNERS).find(([dir]) =>
      sheet.startsWith(dir),
    )?.[1];
    if (owner !== undefined && !by.has(owner))
      found.push(`${sheet} is not imported by ${owner}`);
    if (owner === undefined && by.size === 0)
      found.push(`${sheet} is imported by no entry`);
  }
  return found;
}

const files = filesUnder(APP);
const SOURCES: Sources = new Map(
  files
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => [file, readFileSync(join(ROOT, file), "utf8")]),
);
const STYLESHEETS = files.filter((file) => file.endsWith(".css"));

describe("the apps' stylesheets", () => {
  it("are imported by the entries alone, and each by the entry that owns it", () => {
    expect(STYLESHEETS.length).toBeGreaterThan(20);
    expect(problems(SOURCES, STYLESHEETS)).toEqual([]);
  });

  it("negative control: a screen importing its own stylesheet is named", () => {
    const planted = new Map(SOURCES);
    const screen = "app/jobs/screens/queues/QueueScreen.tsx";
    planted.set(screen, `import "./queues.css";\n${planted.get(screen)}`);
    expect(problems(planted, STYLESHEETS)).toEqual([
      `${screen} imports app/jobs/screens/queues/queues.css`,
    ]);
  });

  it("negative control: a stylesheet its entry leaves out is named", () => {
    const sheet = "app/security/screens/new/new.css";
    expect(problems(SOURCES, [...STYLESHEETS, sheet])).toEqual([
      `${sheet} is not imported by app/security/main.tsx`,
    ]);
    const kit = "app/kit/components/new.css";
    expect(problems(SOURCES, [...STYLESHEETS, kit])).toEqual([
      `${kit} is imported by no entry`,
    ]);
  });
});
