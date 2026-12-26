/**
 * The checks that keep code in documentation true, shared by @bunnery/jobs'
 * `docs/providers/` (`packages/jobs/__tests__/provider/docsCheck.ts`) and
 * the documentation site (`site/src/snippets.ts`, docs/plans/docs-site/ §6).
 * It imports nothing from either, and runs nothing when imported.
 *
 * - **Code blocks** ({@link codeBlocks}): the fenced blocks of a Markdown or
 *   MDX text, with the attributes after the language (`title="…"`,
 *   `from="…"`, `twoslash`) and @bunnery/jobs' `<!-- excerpt: … -->` marker.
 * - **Quotes**: a block that names a file must equal it ({@link quoteOf},
 *   whole or one `#region`), or appear in it verbatim ({@link isExcerptOf}).
 * - **Snippets** ({@link compileSnippets}): a TypeScript block that names no
 *   file is compiled as a module of its own, with the caller's compiler
 *   options, from a folder the caller chooses, so it resolves packages the
 *   way the caller's real files do.
 * - **Headings and links** ({@link slug}, {@link anchorsOf},
 *   {@link linksOf}): GitHub's anchors, and the inline links outside code.
 * - **Imports** ({@link importsOf}, {@link missingImports}): every name a
 *   text's code imports from a package exists in the entry it names (#1082).
 *   The package READMEs' test (`scripts/__tests__/readmeImports.test.ts`)
 *   reads them.
 * - **Plan citations** ({@link PLAN_CITATION}, {@link planCitations},
 *   {@link DECLARATION_PLAN_CITATION}): public text never cites the plans a
 *   package was built from. The package READMEs' test
 *   (`scripts/__tests__/readmePlanCitations.test.ts`) and the site's audit
 *   (`site/src/audit.ts`) read the first pattern; the shipped declarations'
 *   scan (`scripts/dtsPlanCitations.ts`) and each package's
 *   `__tests__/messages.test.ts` read the second.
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
  /** For @bunnery/jobs' `<!-- excerpt: <path> -->` marker, the file it quotes, from the repo root. */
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

/**
 * {@link PLAN_CITATION}, plus the shorter forms JSDoc used for the same
 * thing (#1047): a bare section sign ("(§3.5)") unless it follows an RFC's
 * number on the same line ("RFC 9111 §5.2", "RFC 9842 §2.2, §4 and §5"), a bare question or requirement number in a
 * list or parentheses ("(Q8)", "R21)", "Q3,"), and a Markdown file's name
 * other than a README, a CHANGELOG or an AGENTS.md (the file coding agents
 * read, which @bunnery/create writes into an app) (a plan's document), unless it is one a
 * package ships (@bunnery/jobs' `docs/providers/`, @bunnery/ui's `guides/`), and the
 * plans' milestone and decision names: "Q-C11", "(D25)", "decision D7",
 * "AD (a)", "CP4", "(V13)" or "V9's", "N-D6", "PR V7a"; and a plan named
 * without a section ("(@bunnery/security plan)", "plan Status", "the plan's
 * evidence", "risk R3"). For the declarations a package ships in `dts/`, whose prose is
 * written in code and has no RFC tables or file lists of its own.
 */
export const DECLARATION_PLAN_CITATION = new RegExp(
  `${PLAN_CITATION.source}|(?<!\\bRFC \\d{3,5}(?:'s)? (?:§[\\d.]+(?:, | and | or ))*)§|\\([QR]\\d+\\b|\\b[QR]\\d+\\)|\\b[QR]\\d+[,;]|(?<!docs\\/providers\\/|guides\\/|[\\w-])(?!README\\.md\\b|CHANGELOG\\.md\\b|AGENTS\\.md\\b)[\\w-]+\\.md\\b|\\bQ-[A-Z]{1,2}\\d|\\(D\\d+\\)|\\b(?:decisions?|plan) D\\d|\\bD(?:[2-9]|\\d{2,})'s\\b|\\bAD (?:\\(|phase)|\\bCP\\d+\\b|\\(V\\d+[a-z]?\\b|\\bV\\d+[a-z]?(?:'s\\b|\\))|\\b(?:N-D|TC D)\\d|\\bPR [A-Z]\\d|\\b(?:bun-[\\w-]+|typed-client|encryption|summon-[\\w-]+|analytics) plan\\b|\\bplan (?:Status|risk|[A-Z]{1,2}\\d|[a-z]+(?:-[a-z]+)+\\b)|\\bplan's (?:evidence|slot|[A-Z]{1,2}\\d)|\\b(?:the plan says|of the plan)\\b|\\b[Rr]isk R\\d`,
);

/**
 * The lines of `text` that cite a plan, as `"<line number>: <line>"`, numbered
 * from 1. `pattern` is {@link PLAN_CITATION} unless given
 * ({@link DECLARATION_PLAN_CITATION} for code).
 */
export function planCitations(
  text: string,
  pattern: RegExp = PLAN_CITATION,
): string[] {
  return text
    .split("\n")
    .flatMap((line, index) =>
      pattern.test(line) ? [`${index + 1}: ${line.trim()}`] : [],
    );
}

/** One static import, or `export … from`, a Markdown text's code shows. */
export interface MarkdownImport {
  /** The file the import is in, as the caller names it. */
  file: string;
  /** The line it is on in that file, 1-based. */
  line: number;
  /** The module it names, e.g. `@bunnery/common/lib/docs`. */
  from: string;
  /**
   * The names it takes from that module: each export's own name, not a local
   * alias, and `default` for a default import. Empty for a namespace import,
   * `export * from` or a bare `import "…"`.
   */
  names: string[];
}

/** The languages whose blocks {@link importsOf} reads, with the script kind each is parsed as. */
const SCRIPT_KINDS: Readonly<Record<string, ts.ScriptKind>> = {
  ts: ts.ScriptKind.TS,
  typescript: ts.ScriptKind.TS,
  mts: ts.ScriptKind.TS,
  tsx: ts.ScriptKind.TSX,
  js: ts.ScriptKind.JS,
  javascript: ts.ScriptKind.JS,
  mjs: ts.ScriptKind.JS,
  jsx: ts.ScriptKind.JSX,
};

/** An inline code span that is a whole import statement: `` `import { s } from "x"` ``. */
const INLINE_IMPORT =
  /`((?:import|export)\s[^`]*?\bfrom\s*["'][^"'`]+["'];?)`/g;

/** The imports and re-exports of one piece of code, `line` being the Markdown line its first line is on. */
function importsInCode(
  file: string,
  line: number,
  code: string,
  kind: ts.ScriptKind,
): MarkdownImport[] {
  const source = ts.createSourceFile(
    "snippet",
    code,
    ts.ScriptTarget.Latest,
    true,
    kind,
  );
  const found: MarkdownImport[] = [];
  for (const statement of source.statements) {
    let from: ts.Expression | undefined;
    let names: string[] = [];
    if (ts.isImportDeclaration(statement)) {
      from = statement.moduleSpecifier;
      const clause = statement.importClause;
      if (clause?.name !== undefined) {
        names.push("default");
      }
      const bindings = clause?.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        names.push(
          ...bindings.elements.map((element) =>
            (element.propertyName ?? element.name).getText(source),
          ),
        );
      }
    } else if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier !== undefined
    ) {
      from = statement.moduleSpecifier;
      const clause = statement.exportClause;
      names =
        clause !== undefined && ts.isNamedExports(clause)
          ? clause.elements.map((element) =>
              (element.propertyName ?? element.name).getText(source),
            )
          : [];
    }
    if (from === undefined || !ts.isStringLiteral(from)) {
      continue;
    }
    found.push({
      file,
      line:
        line +
        source.getLineAndCharacterOfPosition(statement.getStart(source)).line,
      from: from.text,
      names,
    });
  }
  return found;
}

/**
 * The static imports and `export … from` re-exports a Markdown or MDX text
 * shows: in its TypeScript and JavaScript blocks, and in the inline code
 * spans that are a whole statement (`` `import { s } from "x"` ``), in order.
 * Dynamic `import()` is not read.
 */
export function importsOf(file: string, markdown: string): MarkdownImport[] {
  const found: MarkdownImport[] = [];
  for (const block of codeBlocks(file, markdown)) {
    const kind = SCRIPT_KINDS[block.lang];
    if (kind !== undefined) {
      found.push(...importsInCode(file, block.line + 1, block.code, kind));
    }
  }
  let fenced = false;
  markdown.split("\n").forEach((text, index) => {
    if (/^\s*```/.test(text)) {
      fenced = !fenced;
      return;
    }
    if (fenced) {
      return;
    }
    for (const match of text.matchAll(INLINE_IMPORT)) {
      found.push(...importsInCode(file, index + 1, match[1], ts.ScriptKind.TS));
    }
  });
  return found.sort((a, b) => a.line - b.line);
}

/** A stylesheet's specifier, which {@link missingImports} skips. */
const STYLESHEET = /\.(?:css|scss|sass|less)$/;

/** How {@link missingImports} resolves. */
export interface ImportCheckOptions {
  /** The compiler options modules are resolved and read with, e.g. a project's parsed `tsconfig.json`. */
  options: ts.CompilerOptions;
  /** The folder the imports are resolved from, as if written in a file there. */
  dir: string;
  /** Which modules to check, by specifier; the rest are skipped. Default: every one. */
  only?: (specifier: string) => boolean;
}

/**
 * What is wrong with `imports`, one line each, as `file:line: …`: a module
 * that does not resolve, and a name its module does not export (as a value
 * or a type, directly or through `export *`). A stylesheet import is
 * skipped. Reads the modules with
 * TypeScript's checker, in one program.
 */
export function missingImports(
  imports: readonly MarkdownImport[],
  { options, dir, only = () => true }: ImportCheckOptions,
): string[] {
  // A stylesheet is not a module TypeScript resolves, and imports no names.
  const checked = imports.filter(
    (use) => only(use.from) && !STYLESHEET.test(use.from),
  );
  const containing = resolve(dir, "__imports__.ts");
  const resolved = new Map<string, string | undefined>();
  for (const { from } of checked) {
    if (!resolved.has(from)) {
      resolved.set(
        from,
        ts.resolveModuleName(from, containing, options, ts.sys).resolvedModule
          ?.resolvedFileName,
      );
    }
  }
  const files = [...new Set(resolved.values())].filter(
    (path): path is string => path !== undefined,
  );
  const program = ts.createProgram({
    rootNames: files,
    options: { ...options, noEmit: true },
  });
  const checker = program.getTypeChecker();
  const exportsOf = new Map<string, Set<string>>();
  for (const path of files) {
    const source = program.getSourceFile(path);
    const symbol =
      source === undefined ? undefined : checker.getSymbolAtLocation(source);
    exportsOf.set(
      path,
      new Set(
        symbol === undefined
          ? []
          : checker.getExportsOfModule(symbol).map((exported) => exported.name),
      ),
    );
  }
  const problems: string[] = [];
  for (const use of checked) {
    const path = resolved.get(use.from);
    if (path === undefined) {
      problems.push(`${use.file}:${use.line}: "${use.from}" does not resolve`);
      continue;
    }
    const exported = exportsOf.get(path)!;
    for (const name of use.names) {
      if (!exported.has(name)) {
        problems.push(
          `${use.file}:${use.line}: "${use.from}" does not export ${name}`,
        );
      }
    }
  }
  return problems;
}
