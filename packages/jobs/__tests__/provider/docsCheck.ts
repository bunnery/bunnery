import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type ts from "typescript";
import type { CodeBlock } from "../../../../scripts/docsCheck";
import {
  anchorsOf,
  checkExcerpts as checkExcerptsIn,
  compileSnippets as compileSnippetsWith,
  compilerOptionsOf,
  linksOf,
} from "../../../../scripts/docsCheck";
import { PACKAGE } from "./referenceCheck";

export type { CodeBlock, MarkdownLink } from "../../../../scripts/docsCheck";
export {
  anchorsOf,
  codeBlocks,
  isExcerptOf,
  linksOf,
  slug,
} from "../../../../scripts/docsCheck";

/**
 * The checks that keep `docs/providers/` true (plugins §15.6): its code
 * blocks and its links.
 *
 * **Code blocks.** Every ` ```ts ` block is one of two kinds:
 *
 * - an **excerpt**, marked by `<!-- excerpt: <path from the repo root> -->`
 *   among the comments just above its fence (with `<!-- eslint-skip -->`
 *   right above the fence, since an excerpt is rarely a whole module and
 *   lints as one): it must appear verbatim, as consecutive
 *   lines, in that file (a common indentation may be removed). The starter
 *   template's files are typechecked and tested by its own gate, so an
 *   excerpt of them is checked by being one;
 * - a **snippet**, anything else: compiled as a module of its own, with the
 *   package's compiler options, against the package's source. The template's
 *   package name, `bun-jobs-provider-example`, resolves to its `src/`, so a
 *   user-facing snippet can import the worked example.
 *
 * Blocks in any other language (`bash`, `text`, `json`) are not checked.
 *
 * **Links.** A relative link must name a file that exists and stays inside
 * the package (the docs ship in the tarball, where nothing outside it
 * exists), and its `#anchor`, if any, a heading in it. A link to this repo
 * on GitHub (`https://github.com/bunnery/bunnery/{blob,tree}/develop/…`)
 * must name a path that exists here, or on `origin/develop` when this tree
 * is behind it. Other absolute links are not fetched.
 *
 * The parsing, quoting and compiling are the repo's shared
 * `scripts/docsCheck.ts`, which the documentation site uses too; this file
 * binds them to the package: its paths, its compiler options, its links.
 */

/** The repo root. */
export const REPO = resolve(PACKAGE, "../..");

/** The docs directory. */
export const DOCS = join(PACKAGE, "docs/providers");

/** The remote-worker guides, checked by the same rules. */
export const REMOTE_DOCS = join(PACKAGE, "docs/remote");

/** The template's source, for snippets that import the worked example. */
const TEMPLATE_ENTRY = join(REPO, "templates/compute-provider/src/index.ts");

/** The Markdown files under `dir` (the provider docs by default), relative to the package, sorted. */
export function docFiles(dir: string = DOCS): string[] {
  return (readdirSync(dir, { recursive: true }) as string[])
    .filter((name) => name.endsWith(".md"))
    .map((name) => relative(PACKAGE, join(dir, name)))
    .sort();
}

/** What is wrong with the excerpts among `blocks`, one line each. */
export function checkExcerpts(
  blocks: readonly CodeBlock[],
  read: (path: string) => string | undefined = (path) => {
    const absolute = join(REPO, path);
    return existsSync(absolute) ? readFileSync(absolute, "utf8") : undefined;
  },
): string[] {
  return checkExcerptsIn(blocks, read);
}

/** The package's compiler options, with the template and the entries mapped to one copy of the source. */
function snippetOptions(): ts.CompilerOptions {
  const options = compilerOptionsOf(join(PACKAGE, "tsconfig.json"));
  return {
    ...options,
    noEmit: true,
    baseUrl: PACKAGE,
    // One copy of @bunnery/jobs for the snippets and the template alike: the
    // template's own install is a second copy, whose brand symbols would
    // not be the package's.
    paths: {
      ...options.paths,
      "@bunnery/jobs": ["./lib/index.ts"],
      "@bunnery/jobs/provider": ["./lib/provider/index.ts"],
      "@bunnery/jobs/provider/testing": ["./lib/provider/testing/index.ts"],
      "@bunnery/jobs/remote": ["./lib/remote/index.ts"],
      "@bunnery/jobs/remote/serve": ["./lib/remote/serve/index.ts"],
      "@bunnery/jobs/summon": ["./lib/summon/index.ts"],
      "bun-jobs-provider-example": [relative(PACKAGE, TEMPLATE_ENTRY)],
    },
  };
}

/** Compiles every snippet among `blocks`; answers the diagnostics, one line each. */
export function compileSnippets(blocks: readonly CodeBlock[]): string[] {
  // From a folder beside the docs that never exists on disk.
  return compileSnippetsWith(blocks, {
    options: snippetOptions(),
    dir: join(DOCS, "__snippets__"),
  });
}

/** This repo on GitHub, on the develop branch. */
const GITHUB =
  /^https:\/\/github\.com\/bunnery\/bunnery\/(?:blob|tree)\/develop\/([^#?]+)(?:#(.*))?$/;

/** Whether a path exists on `origin/develop`; `false` when git or the ref is not there. */
export function onOriginDevelop(path: string): boolean {
  const result = Bun.spawnSync({
    cmd: ["git", "cat-file", "-e", `origin/develop:${path}`],
    cwd: REPO,
    stdout: "ignore",
    stderr: "ignore",
  });
  return result.exitCode === 0;
}

/** What a link check found. */
export interface LinkReport {
  /** Links that do not resolve, one line each. */
  broken: string[];
  /** GitHub links accepted only because `origin/develop` has them. */
  developOnly: string[];
  /** How many links were checked. */
  checked: number;
}

/**
 * Checks the links of one Markdown file. `file` is its path relative to the
 * package; `markdown` its text (the file itself unless given).
 */
export function checkLinks(
  file: string,
  markdown: string = readFileSync(join(PACKAGE, file), "utf8"),
  onDevelop: (path: string) => boolean = onOriginDevelop,
): LinkReport {
  const report: LinkReport = { broken: [], developOnly: [], checked: 0 };
  const from = join(PACKAGE, file);
  for (const link of linksOf(markdown)) {
    const where = `${file}:${link.line}: ${link.target}`;
    const github = GITHUB.exec(link.target);
    if (github !== null) {
      report.checked++;
      const path = decodeURIComponent(github[1].replace(/\/$/, ""));
      if (existsSync(join(REPO, path))) {
        continue;
      }
      if (onDevelop(path)) {
        report.developOnly.push(where);
      } else {
        report.broken.push(`${where} (no such path in the repo)`);
      }
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(link.target)) {
      continue;
    }
    report.checked++;
    const [pathPart, anchor] = link.target.split("#", 2) as [
      string,
      string | undefined,
    ];
    const target =
      pathPart === "" ? from : resolve(dirname(from), decodeURI(pathPart));
    if (!target.startsWith(PACKAGE + sep) && target !== PACKAGE) {
      report.broken.push(`${where} (leaves the package: it will not ship)`);
      continue;
    }
    if (pathPart !== "" && !existsSync(target)) {
      report.broken.push(`${where} (no such file)`);
      continue;
    }
    if (anchor !== undefined && anchor !== "") {
      if (!target.endsWith(".md")) {
        report.broken.push(`${where} (an anchor into a non-Markdown file)`);
        continue;
      }
      const text = target === from ? markdown : readFileSync(target, "utf8");
      if (!anchorsOf(text).has(anchor)) {
        report.broken.push(`${where} (no heading for #${anchor})`);
      }
    }
  }
  return report;
}
