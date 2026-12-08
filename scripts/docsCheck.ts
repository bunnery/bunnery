/**
 * The checks that keep code in documentation true, shared by bun-jobs'
 * `docs/providers/` (`packages/bun-jobs/__tests__/provider/docsCheck.ts`) and
 * the documentation site (`site/src/snippets.ts`, docs/plans/docs-site/ §6).
 * It imports nothing from either, and runs nothing when imported.
 *
 * - **Code blocks** ({@link codeBlocks}): the fenced blocks of a Markdown or
 *   MDX text, with the attributes after the language (`title="…"`,
 *   `from="…"`, `twoslash`) and bun-jobs' `<!-- excerpt: … -->` marker.
 * - **Quotes**: a block that names a file must equal it ({@link quoteOf},
 *   whole or one `#region`), or appear in it verbatim ({@link isExcerptOf}).
 * - **Snippets** ({@link compileSnippets}): a TypeScript block that names no
 *   file is compiled as a module of its own, with the caller's compiler
 *   options, from a folder the caller chooses, so it resolves packages the
 *   way the caller's real files do.
 * - **Headings and links** ({@link slug}, {@link anchorsOf},
 *   {@link linksOf}): GitHub's anchors, and the inline links outside code.
 * - **Plan citations** ({@link PLAN_CITATION}, {@link planCitations}): public
 *   text never cites the plans a package was built from. The package READMEs'
 *   test (`scripts/__tests__/readmePlanCitations.test.ts`) and the site's
 *   audit (`site/src/audit.ts`) both read this pattern.
 */
import { resolve } from "node:path";
import ts from "typescript";

/** One fenced code block of a Markdown or MDX file. */
export interface CodeBlock {
  /** The file the block is in, as the caller names it. */
  file: string;
  /** The opening fence's line number, 1-based. */
  line: number;
  /** The fence's language, e.g. `ts`; empty when it has none. */
  lang: string;
  /** Everything on the fence line after the language, trimmed. */
  meta: string;
  /** The block's text, without its fences. */
  code: string;
  /** The `title="…"` attribute: the file name or "Terminal" a page shows. */
  title?: string;
  /** The `from="…"` attribute: the file the block shows, from the repo root, with an optional `#region`. */
  from?: string;
  /** For bun-jobs' `<!-- excerpt: <path> -->` marker, the file it quotes, from the repo root. */
  excerptOf?: string;
}

/** One `name="value"` attribute of a fence's meta. */
const attribute = (meta: string, name: string): string | undefined =>
  new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(meta)?.[1];

/** The fenced code blocks of a Markdown or MDX text, in order. */
export function codeBlocks(file: string, markdown: string): CodeBlock[] {
  const lines = markdown.split("\n");
  const blocks: CodeBlock[] = [];
  for (let index = 0; index < lines.length; index++) {
    const open = /^\s*(`{3,})/.exec(lines[index]);
    if (open === null) {
      continue;
    }
    const fence = open[1];
    const after = lines[index].slice(open[0].length);
    const lang = /^\S*/.exec(after)![0];
    const body: string[] = [];
    let end = index + 1;
    for (; end < lines.length; end++) {
      if (lines[end].trimStart().startsWith(fence)) {
        break;
      }
      body.push(lines[end]);
    }
    // The marker is among the HTML comments just above the fence (an
    // `<!-- eslint-skip -->` must be the one right above it).
    let marker: RegExpExecArray | null = null;
    for (let above = index - 1; above >= 0 && marker === null; above--) {
      const text = lines[above].trim();
      if (text !== "" && !/^<!--.*-->$/.test(text)) {
        break;
      }
      marker = /^<!--\s*excerpt:\s*(\S+)\s*-->$/.exec(text);
    }
    const meta = after.slice(lang.length).trim();
    const title = attribute(meta, "title");
    const from = attribute(meta, "from");
    blocks.push({
      file,
      line: index + 1,
      lang,
      meta,
      code: body.join("\n"),
      ...(title === undefined ? {} : { title }),
      ...(from === undefined ? {} : { from }),
      ...(marker === null ? {} : { excerptOf: marker[1] }),
    });
    index = end;
  }
  return blocks;
}

/**
 * Whether `excerpt` appears in `source` as consecutive lines, allowing one
 * common indentation to have been removed from the excerpt.
 */
export function isExcerptOf(excerpt: string, source: string): boolean {
  const wanted = excerpt.replace(/\n+$/, "").split("\n");
  const lines = source.split("\n");
  if (wanted.length === 0 || wanted[0] === "") {
    return false;
  }
  for (let start = 0; start + wanted.length <= lines.length; start++) {
    const first = lines[start];
    // The indentation removed from the excerpt: whitespace only.
    const prefix = first.slice(0, first.length - wanted[0].length);
    if (!first.endsWith(wanted[0]) || prefix.trim() !== "") {
      continue;
    }
    const matches = wanted.every((line, offset) => {
      const actual = lines[start + offset];
      return line === "" ? actual.trim() === "" : actual === prefix + line;
    });
    if (matches) {
      return true;
    }
  }
  return false;
}

/** What is wrong with the excerpts among `blocks`, one line each. `read` answers a file's text by its path, or `undefined`. */
export function checkExcerpts(
  blocks: readonly CodeBlock[],
  read: (path: string) => string | undefined,
): string[] {
  const problems: string[] = [];
  for (const block of blocks) {
    if (block.excerptOf === undefined) {
      continue;
    }
    const source = read(block.excerptOf);
    if (source === undefined) {
      problems.push(
        `${block.file}:${block.line}: excerpt of ${block.excerptOf}, which does not exist`,
      );
    } else if (!isExcerptOf(block.code, source)) {
      problems.push(
        `${block.file}:${block.line}: not a verbatim excerpt of ${block.excerptOf}`,
      );
    }
  }
  return problems;
}

/** A line that opens or closes a region: `// #region name`, `# #endregion`. */
const REGION = /#(end)?region\b\s*(\S*)/;

/**
 * What a block naming `source` must say: the whole file, or with `region` the
 * lines between `#region <region>` and the next `#endregion` (in any comment
 * style), without their common indentation and without other region markers.
 * Trailing blank lines are dropped. `undefined` when the region is missing.
 */
export function quoteOf(source: string, region?: string): string | undefined {
  let lines = source.split("\n");
  if (region !== undefined) {
    const start = lines.findIndex((line) => {
      const marker = REGION.exec(line);
      return marker !== null && marker[1] === undefined && marker[2] === region;
    });
    if (start === -1) {
      return undefined;
    }
    const end = lines.findIndex(
      (line, index) => index > start && REGION.exec(line)?.[1] === "end",
    );
    lines = lines
      .slice(start + 1, end === -1 ? undefined : end)
      .filter((line) => !REGION.test(line));
    const indent = Math.min(
      ...lines
        .filter((line) => line.trim() !== "")
        .map((line) => /^\s*/.exec(line)![0].length),
    );
    lines = lines.map((line) =>
      line.slice(Number.isFinite(indent) ? indent : 0),
    );
  }
  while (lines.length > 0 && lines.at(-1)!.trim() === "") {
    lines.pop();
  }
  return lines.join("\n");
}

/** Where a snippet is compiled from: a module in `dir` that never exists on disk. */
function snippetPath(block: CodeBlock, dir: string): string {
  const name = block.file.replace(/[/\\]/g, "_").replace(/\.mdx?$/, "");
  return resolve(
    dir,
    `${name}.line${block.line}.${block.lang === "tsx" ? "tsx" : "ts"}`,
  );
}

/** How {@link compileSnippets} compiles. */
export interface SnippetOptions {
  /** The compiler options, e.g. a project's parsed `tsconfig.json`. `noEmit` is added. */
  options: ts.CompilerOptions;
  /**
   * The folder the snippets are compiled from, as if each were a file there:
   * packages resolve from its `node_modules` and those above it.
   */
  dir: string;
}

/** The compiler options of a `tsconfig.json`, read the way `tsc -p` reads them. Throws on a config error. */
export function compilerOptionsOf(configPath: string): ts.CompilerOptions {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(
          ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
        );
      },
    },
  );
  if (parsed === undefined) {
    throw new Error(`could not read ${configPath}`);
  }
  return parsed.options;
}

/**
 * Compiles every `ts` and `tsx` block among `blocks` that quotes no file
 * (neither `from` nor an excerpt), each as a module of its own, in one
 * program; answers the diagnostics, one line each, as `file:line: TSnnnn …`
 * with the line in the Markdown file, in file and line order.
 */
export function compileSnippets(
  blocks: readonly CodeBlock[],
  { options, dir }: SnippetOptions,
): string[] {
  const snippets = blocks.filter(
    (block) =>
      (block.lang === "ts" || block.lang === "tsx") &&
      block.excerptOf === undefined &&
      block.from === undefined,
  );
  if (snippets.length === 0) {
    return [];
  }
  const virtual = new Map(
    snippets.map((block) => [snippetPath(block, dir), block] as const),
  );
  const compile: ts.CompilerOptions = { ...options, noEmit: true };
  const host = ts.createCompilerHost(compile, true);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.readFile = (path) => virtual.get(resolve(path))?.code ?? readFile(path);
  host.fileExists = (path) => virtual.has(resolve(path)) || fileExists(path);
  host.getSourceFile = (path, language, onError, create) => {
    const block = virtual.get(resolve(path));
    return block === undefined
      ? getSourceFile(path, language, onError, create)
      : ts.createSourceFile(path, block.code, language, true);
  };
  const program = ts.createProgram({
    rootNames: [...virtual.keys()],
    options: compile,
    host,
  });
  return (
    ts
      .getPreEmitDiagnostics(program)
      .filter(
        (diagnostic) =>
          diagnostic.file !== undefined &&
          virtual.has(resolve(diagnostic.file.fileName)),
      )
      .map((diagnostic) => {
        const block = virtual.get(resolve(diagnostic.file!.fileName))!;
        const line =
          block.line +
          diagnostic.file!.getLineAndCharacterOfPosition(diagnostic.start ?? 0)
            .line +
          1;
        return {
          file: block.file,
          line,
          text: `${block.file}:${line}: TS${diagnostic.code} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`,
        };
      })
      // In the order of the pages, and of the lines in each.
      .sort((a, b) =>
        a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1,
      )
      .map(({ text }) => text)
  );
}

/** GitHub's anchor for a heading's text. */
export function slug(heading: string): string {
  return heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** The anchors a Markdown text's headings make, duplicates numbered as GitHub numbers them. */
export function anchorsOf(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const counts = new Map<string, number>();
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    const heading = fenced ? null : /^#{1,6}\s(.*)$/.exec(line);
    if (heading === null) {
      continue;
    }
    // A closing run of `#`s is not part of the text.
    const base = slug(heading[1].replace(/\s#+\s*$/, ""));
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    anchors.add(seen === 0 ? base : `${base}-${seen}`);
  }
  return anchors;
}

/** One link in a Markdown text. */
export interface MarkdownLink {
  /** The line it is on, 1-based. */
  line: number;
  /** Its target as written. */
  target: string;
}

/** The inline links of a Markdown text, outside code. */
export function linksOf(markdown: string): MarkdownLink[] {
  const links: MarkdownLink[] = [];
  let fenced = false;
  markdown.split("\n").forEach((text, index) => {
    if (/^\s*```/.test(text)) {
      fenced = !fenced;
      return;
    }
    if (fenced) {
      return;
    }
    const prose = text.replace(/`[^`]*`/g, "");
    for (const match of prose.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      links.push({ line: index + 1, target: match[1] });
    }
  });
  return links;
}

/**
 * A plan citation in prose: "plan §3.5", "(plan Q8)", "the plan's evidence
 * E15", "storage.md §4", a link into `docs/plans/`, a "sub-plan", or a PR
 * name such as "PR-AN". Not "§" alone (READMEs cite RFC sections) and not
 * "the plan's" alone (a hosting plan's limits).
 */
export const PLAN_CITATION =
  /\bplan §|\bplan [QR]\d|\bevidence E\d|\b[\w-]+\.md §|docs\/plans\/|\bsub-plan\b|\bPR-[A-Z][A-Z0-9]*\b/;

/** The lines of `text` that cite a plan, as `"<line number>: <line>"`, numbered from 1. */
export function planCitations(text: string): string[] {
  return text
    .split("\n")
    .flatMap((line, index) =>
      PLAN_CITATION.test(line) ? [`${index + 1}: ${line.trim()}`] : [],
    );
}
