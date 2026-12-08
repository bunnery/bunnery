/**
 * The code in the pages, held to the code in the repo (docs/plans/docs-site/
 * §6). Three rules, over every page in `content/`:
 *
 * - **Same text.** A block with `from="<path>"` shows that file whole, and
 *   with `from="<path>#<name>"` the lines between `#region <name>` and
 *   `#endregion`. The path is from the repo root and under `examples/`, whose
 *   files `scripts/typecheck.ts` checks. `--write` puts each file's text into
 *   the page. A block may also show a block of another page
 *   (`from="site/content/security/quick-start.mdx"`): that page must have a
 *   block with the same language, title and text. The run check runs it
 *   there, and not where it is shown again.
 * - **Types.** A `ts` or `tsx` block with no `from` is compiled on its own,
 *   with `examples/docs/tsconfig.json`'s options, as if it were a file there.
 * - **Nothing untested.** A JavaScript block (`js`, `jsx`, …) with no `from`
 *   fails: write it in TypeScript, or as a file. And a file under
 *   `examples/docs/` that no page shows fails, so a renamed page leaves nothing
 *   behind. Not the `*.gen.ts` files a page's `bun-client generate` writes,
 *   nor the `package.json`, `bun.lock` and `tsconfig.json` of a page folder
 *   that is a project of its own (`scripts/typecheck.ts` lists it).
 *
 * The parsing, quoting and compiling are the repo's shared
 * `scripts/docsCheck.ts`, which @bunnery/jobs' provider docs use too.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { CodeBlock } from "../../scripts/docsCheck";
import {
  codeBlocks,
  compileSnippets,
  compilerOptionsOf,
  quoteOf,
} from "../../scripts/docsCheck";

/** The repository's root. */
export const REPO = join(import.meta.dir, "../..");

/** Where the files the pages show live, from the repo root. */
export const EXAMPLES = "examples/docs";

/** Languages that are code but cannot be compiled on their own here. */
const UNTESTED = new Set([
  "js",
  "jsx",
  "mjs",
  "cjs",
  "mts",
  "cts",
  "javascript",
  "typescript",
]);

/** What one page's check found. */
export interface PageCheck {
  /** One line per problem, as `file:line: what`. */
  problems: string[];
  /** The page's text, with each `from` block set to its file's text. */
  text: string;
  /** Its blocks. */
  blocks: CodeBlock[];
}

/** The first line where two texts differ, for a message a writer can act on. */
function firstDifference(page: string, file: string): string {
  const a = page.split("\n");
  const b = file.split("\n");
  const at = a.findIndex((line, index) => line !== b[index]);
  const index = at === -1 ? a.length : at;
  const show = (line: string | undefined) =>
    line === undefined ? "nothing" : JSON.stringify(line);
  return `at its line ${index + 1} the page has ${show(a[index])}, the file ${show(b[index])}`;
}

/**
 * Checks one page's `from` blocks and JavaScript blocks. `file` names the page
 * in messages; `read` answers a repo file's text by its path, or `undefined`.
 */
export function checkPage(
  file: string,
  text: string,
  read: (path: string) => string | undefined,
): PageCheck {
  const blocks = codeBlocks(file, text);
  const problems: string[] = [];
  const lines = text.split("\n");
  // From the last block up, so that a rewrite leaves earlier line numbers alone.
  for (const block of blocks.toReversed()) {
    const at = `${file}:${block.line}`;
    if (block.from === undefined) {
      if (UNTESTED.has(block.lang))
        problems.push(
          `${at}: a ${block.lang} block is neither compiled nor a file's text. Write it as ts, or give it from="${EXAMPLES}/…"`,
        );
      continue;
    }
    const [path, region] = block.from.split("#", 2) as [
      string,
      string | undefined,
    ];
    const page = /^site\/content\/.+\.mdx$/.test(path);
    if (
      (!path.startsWith("examples/") && !page) ||
      path.includes("..") ||
      (page && region !== undefined)
    ) {
      problems.push(
        `${at}: from="${block.from}" must name a file under examples/, which scripts/typecheck.ts checks, or a page in site/content/`,
      );
      continue;
    }
    const source = read(path);
    if (source === undefined) {
      problems.push(`${at}: from="${block.from}" names no file`);
      continue;
    }
    if (page) {
      // A command and its result shown again: the page they come from runs them.
      const shown = codeBlocks(path, source).some(
        (other) =>
          other.from === undefined &&
          other.lang === block.lang &&
          other.title === block.title &&
          other.code === block.code,
      );
      if (!shown)
        problems.push(
          `${at}: ${path} has no ${block.lang} block titled "${block.title ?? ""}" with this text`,
        );
      continue;
    }
    const quote = quoteOf(source, region);
    if (quote === undefined) {
      problems.push(`${at}: ${path} has no "#region ${region}"`);
      continue;
    }
    if (quote === block.code) continue;
    problems.push(
      `${at}: differs from ${block.from}: ${firstDifference(block.code, quote)}. bun run snippets --write copies the file in`,
    );
    const body = block.code === "" ? 0 : block.code.split("\n").length;
    lines.splice(block.line, body, ...quote.split("\n"));
  }
  return { problems: problems.reverse(), text: lines.join("\n"), blocks };
}

/** What {@link checkSnippets} reads. Each has the site's own as its default. */
export interface SnippetOptions {
  /** The folder of pages. */
  content?: string;
  /** The repository's root, which `from` paths start at. */
  repo?: string;
  /** Writes each `from` file's text into its page instead of reporting the difference. */
  write?: boolean;
  /**
   * Looks for files no page shows under this folder of the repo; `false` skips
   * it (a folder of pages other than the site's own shows only some of them).
   */
  examples?: string | false;
}

/** What {@link checkSnippets} found. */
export interface SnippetReport {
  /** One line per problem. Empty when every page passes. */
  problems: string[];
  /** The pages `write` changed, from the repo root. */
  written: string[];
  /** How many blocks show a file. */
  quoted: number;
  /** How many blocks were compiled on their own. */
  compiled: number;
}

/** Checks every page of `content`: same text, types and nothing untested. */
export async function checkSnippets(
  options: SnippetOptions = {},
): Promise<SnippetReport> {
  const repo = options.repo ?? REPO;
  const content = options.content ?? join(repo, "site/content");
  const examples = options.examples ?? EXAMPLES;
  const read = (path: string) => {
    const absolute = join(repo, path);
    return existsSync(absolute) ? readFileSync(absolute, "utf8") : undefined;
  };
  const report: SnippetReport = {
    problems: [],
    written: [],
    quoted: 0,
    compiled: 0,
  };
  const all: CodeBlock[] = [];
  const shown = new Set<string>();
  const names = await Array.fromAsync(new Bun.Glob("**/*.mdx").scan(content));
  for (const name of names.sort()) {
    const path = join(content, name);
    const file = relative(repo, path);
    const text = await Bun.file(path).text();
    const page = checkPage(file, text, read);
    all.push(...page.blocks);
    for (const block of page.blocks)
      if (block.from !== undefined) {
        report.quoted++;
        shown.add(block.from.split("#")[0]);
      }
    if (options.write && page.text !== text) {
      await Bun.write(path, page.text);
      report.written.push(file);
    }
    report.problems.push(
      ...(options.write
        ? page.problems.filter(
            (problem) => !problem.includes(": differs from "),
          )
        : page.problems),
    );
  }
  const compiled = all.filter(
    (block) =>
      (block.lang === "ts" || block.lang === "tsx") && block.from === undefined,
  );
  report.compiled = compiled.length;
  report.problems.push(
    ...compileSnippets(compiled, {
      options: compilerOptionsOf(join(repo, EXAMPLES, "tsconfig.json")),
      dir: join(repo, EXAMPLES, "__snippets__"),
    }),
  );
  if (examples !== false)
    report.problems.push(...(await unshown(repo, examples, shown)));
  return report;
}

/** The files of a page folder that is a project of its own which no page shows. */
const PROJECT_FILES = new Set(["package.json", "bun.lock", "tsconfig.json"]);

/**
 * The files in a page's folder of `examples` (`<section>/<page>/…`, from the
 * repo root) that are not in `shown`, as problems. A generated `.gen.ts` file
 * is exempt: a command on the page writes it. So are the `package.json`,
 * `bun.lock` and `tsconfig.json` of a folder that is a project of its own.
 */
export async function unshown(
  repo: string,
  examples: string,
  shown: ReadonlySet<string>,
): Promise<string[]> {
  const problems: string[] = [];
  // A page's folder is `<section>/<page>/`; the project's own files sit above.
  const files = new Bun.Glob("*/*/**/*").scan({
    cwd: join(repo, examples),
    onlyFiles: true,
  });
  // A page folder with a package.json of its own is a project: its
  // manifest, lock and tsconfig.json are not files a reader copies.
  const projects = new Set<string>();
  for await (const manifest of new Bun.Glob("*/**/package.json").scan({
    cwd: join(repo, examples),
    onlyFiles: true,
  }))
    if (!manifest.includes("node_modules/"))
      projects.add(manifest.slice(0, -"package.json".length));
  const projectFile = (name: string) => {
    const slash = name.lastIndexOf("/") + 1;
    return (
      projects.has(name.slice(0, slash)) && PROJECT_FILES.has(name.slice(slash))
    );
  };
  for await (const name of files) {
    const path = `${examples}/${name}`;
    // A `.gen.ts` file is what a command on the page writes (@bunnery/client
    // generate), kept so the folder type-checks; the run check makes it anew.
    if (name.endsWith(".gen.ts")) continue;
    if (
      !name.includes("node_modules/") &&
      !projectFile(name) &&
      !shown.has(path)
    )
      problems.push(
        `${path}: no page shows it. Show it with from="${path}", or delete it`,
      );
  }
  return problems.sort();
}
