/**
 * The checks that keep the bunnery agent skill (`plugins/bunnery/`) true,
 * as pure functions over its text, so `scripts/__tests__/skill.test.ts` can
 * run each on the real files and on a planted mistake. Each answers its
 * problems, one line each, and an empty list when there are none.
 *
 * - {@link frontmatterProblems}: SKILL.md's frontmatter, by the Agent Skills
 *   format (agentskills.io/specification) and Anthropic's rules for skills.
 * - {@link importProblems}: every `@bunnery/*` import a code block shows
 *   names an entry the package exports, and names it exports there.
 * - {@link linkProblems}: links resolve (files inside the skill, pages that
 *   are live on the documentation site), one level deep from SKILL.md.
 * - {@link nameProblems}: no 3.x package name, and nothing the rename's
 *   passes would still change.
 * - {@link manifestProblems}: the marketplace and plugin manifests agree.
 *
 * Plan citations are checked with `PLAN_CITATION` from `./docsCheck`.
 */
import { existsSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import ts from "typescript";
import type { EntryExports } from "./build-skill";
import { MARKERS, markdownCopy, SITE_URL } from "./build-skill";
import type { CodeBlock } from "./docsCheck";
import { applyPasses } from "./rename";

/** The most lines a SKILL.md body should have (the skill authoring guidance: under 500). */
export const SKILL_BODY_MAX_LINES = 500;

/** A SKILL.md split into its frontmatter fields and its body. */
export interface ParsedSkill {
  /** The frontmatter's fields, or `undefined` when there is none or it does not parse. */
  data?: Record<string, unknown>;
  /** The text after the frontmatter. */
  body: string;
  /** Why the frontmatter could not be read. */
  error?: string;
}

/** Splits a SKILL.md into its YAML frontmatter and its body. */
export function parseSkill(text: string): ParsedSkill {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (match === null)
    return { body: text, error: "no YAML frontmatter between --- lines" };
  const body = text.slice(match[0].length);
  try {
    const data: unknown = Bun.YAML.parse(match[1]);
    if (data === null || typeof data !== "object" || Array.isArray(data))
      return { body, error: "the frontmatter is not a mapping" };
    return { data: data as Record<string, unknown>, body };
  } catch (error) {
    return { body, error: `the frontmatter is not YAML: ${String(error)}` };
  }
}

/** The fields the Agent Skills format defines. */
const SKILL_FIELDS = new Set([
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  "allowed-tools",
]);

/**
 * What is wrong with a SKILL.md's frontmatter and size. `dirName` is the
 * folder holding it, which the name must equal.
 */
export function frontmatterProblems(text: string, dirName: string): string[] {
  const { data, body, error } = parseSkill(text);
  if (data === undefined) return [error ?? "no frontmatter"];
  const problems: string[] = [];
  for (const key of Object.keys(data))
    if (!SKILL_FIELDS.has(key)) problems.push(`unknown field: ${key}`);
  const { name, description, compatibility } = data;
  if (typeof name !== "string") problems.push("name: missing or not a string");
  else {
    if (name.length < 1 || name.length > 64)
      problems.push("name: must be 1 to 64 characters");
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))
      problems.push(
        "name: lowercase letters, digits and single hyphens only, not at either end",
      );
    if (/anthropic|claude/.test(name))
      problems.push("name: must not contain a reserved word");
    if (name !== dirName)
      problems.push(`name: "${name}" must equal its folder, "${dirName}"`);
  }
  if (typeof description !== "string" || description.trim() === "")
    problems.push("description: missing or empty");
  else {
    if (description.length > 1024)
      problems.push(
        `description: ${description.length} characters, more than 1024`,
      );
    if (/<[a-z/][^>]*>/i.test(description))
      problems.push("description: must not contain XML tags");
    if (/^(?:I|You|We)\b/.test(description.trim()))
      problems.push("description: write it in the third person");
    if (!/\bUse (?:it |this )?when\b/i.test(description))
      problems.push('description: say when to use it ("Use when …")');
  }
  if (
    compatibility !== undefined &&
    (typeof compatibility !== "string" ||
      compatibility.length < 1 ||
      compatibility.length > 500)
  )
    problems.push("compatibility: must be 1 to 500 characters");
  const lines = body.split("\n").length;
  if (lines >= SKILL_BODY_MAX_LINES)
    problems.push(
      `the body has ${lines} lines; keep it under ${SKILL_BODY_MAX_LINES}`,
    );
  return problems;
}

/**
 * A reference file's text with its generated regions blanked (line count
 * kept), so the checks of hand-written text read only that.
 */
export function handWritten(text: string): string {
  const blank = (start: string, end: string, from: string) => {
    const open = from.indexOf(start);
    const close = from.indexOf(end, open);
    if (open === -1 || close === -1) return from;
    const region = from.slice(open, close + end.length);
    return `${from.slice(0, open)}${region.replace(/[^\n]/g, "")}${from.slice(close + end.length)}`;
  };
  return blank(
    MARKERS.generatedStart,
    MARKERS.generatedEnd,
    blank(MARKERS.contentsStart, MARKERS.contentsEnd, text),
  );
}

/** The languages whose blocks are read for imports. */
const CODE = new Set(["ts", "tsx", "js", "jsx", "typescript", "javascript"]);

/**
 * Every `@bunnery/*` import or re-export in `blocks` that names an entry the
 * package does not export, or a name that entry does not export, or a
 * type-only name in a value import.
 */
export function importProblems(
  blocks: readonly CodeBlock[],
  exports: ReadonlyMap<string, EntryExports>,
): string[] {
  const problems: string[] = [];
  for (const block of blocks) {
    if (!CODE.has(block.lang)) continue;
    const file = ts.createSourceFile(
      `block.${block.lang.startsWith("j") ? "jsx" : "tsx"}`,
      block.code,
      ts.ScriptTarget.Latest,
      true,
    );
    const at = (node: ts.Node) =>
      `${block.file}:${block.line + file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
    const visit = (node: ts.Node): void => {
      let specifier: string | undefined;
      let names: { name: string; typeOnly: boolean; node: ts.Node }[] = [];
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        specifier = node.moduleSpecifier.text;
        const clause = node.importClause;
        const clauseTypeOnly = clause?.isTypeOnly ?? false;
        if (clause?.name)
          names.push({
            name: "default",
            typeOnly: clauseTypeOnly,
            node: clause.name,
          });
        const bindings = clause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings))
          names = names.concat(
            bindings.elements.map((element) => ({
              name: (element.propertyName ?? element.name).text,
              typeOnly: clauseTypeOnly || element.isTypeOnly,
              node: element,
            })),
          );
      } else if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        specifier = node.moduleSpecifier.text;
        if (node.exportClause && ts.isNamedExports(node.exportClause))
          names = node.exportClause.elements.map((element) => ({
            name: (element.propertyName ?? element.name).text,
            typeOnly: node.isTypeOnly || element.isTypeOnly,
            node: element,
          }));
      } else if (
        ts.isImportTypeNode(node) &&
        ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteral(node.argument.literal)
      ) {
        specifier = node.argument.literal.text;
        if (node.qualifier)
          names = [
            {
              name: ts.isIdentifier(node.qualifier)
                ? node.qualifier.text
                : node.qualifier.left.getText(),
              typeOnly: true,
              node,
            },
          ];
      }
      if (specifier?.startsWith("@bunnery/")) {
        const entry = exports.get(specifier);
        if (entry === undefined)
          problems.push(
            `${at(node)}: "${specifier}" is not an entry its package exports`,
          );
        else
          for (const { name, typeOnly, node: where } of names) {
            const isValue = entry.values.includes(name);
            const isType = entry.types.includes(name);
            if (!isValue && !isType)
              problems.push(
                `${at(where)}: "${specifier}" does not export ${name}`,
              );
            else if (!isValue && !typeOnly)
              problems.push(
                `${at(where)}: ${name} is a type only; import it with \`import type\``,
              );
          }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return problems;
}

/** One link found in a Markdown text, outside code. */
interface Link {
  line: number;
  target: string;
}

/** The inline links of a Markdown text, outside fences and inline code. */
export function linksIn(markdown: string): Link[] {
  const links: Link[] = [];
  let fenced = false;
  markdown.split("\n").forEach((text, index) => {
    if (/^\s*(?:`{3,}|~{3,})/.test(text)) {
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    const prose = text.replace(/`[^`]*`/g, "");
    for (const match of prose.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g))
      links.push({ line: index + 1, target: match[1] });
    for (const match of prose.matchAll(/<(https?:\/\/[^>\s]+)>/g))
      links.push({ line: index + 1, target: match[1] });
  });
  return links;
}

/** How {@link linkProblems} reads a file's links. */
export interface LinkContext {
  /** The file's path, from the skill's folder (`SKILL.md`, `references/common.md`). */
  file: string;
  /** The files of the skill, from its folder. */
  files: ReadonlySet<string>;
  /** The documentation site's live addresses (`site/published.json`). */
  published: ReadonlySet<string>;
}

/**
 * The links of one skill file that lead nowhere: a relative link to a file
 * the skill does not hold, a link to a site page that is not live (its
 * address or its Markdown copy), and, from a reference file, any link to
 * another file of the skill (references stay one level deep from SKILL.md).
 */
export function linkProblems(markdown: string, context: LinkContext): string[] {
  const problems: string[] = [];
  const copies = new Map(
    [...context.published].map((url) => [markdownCopy(url), url]),
  );
  for (const { line, target } of linksIn(markdown)) {
    const where = `${context.file}:${line}`;
    if (target.startsWith(`${SITE_URL}/`) || target === SITE_URL) {
      const bare = target.split("#")[0];
      const path = bare.slice(SITE_URL.length) || "/";
      const live =
        copies.has(bare) ||
        context.published.has(path) ||
        path === "/llms.txt" ||
        path === "/llms-full.txt";
      if (!live) problems.push(`${where}: ${target} is not a live page`);
      continue;
    }
    if (/^[a-z][\w+.-]*:/i.test(target) || target.startsWith("#")) continue;
    const path = normalize(
      join(dirname(context.file), target.split("#")[0]),
    ).replace(/\\/g, "/");
    if (path.startsWith("..") || !context.files.has(path)) {
      problems.push(`${where}: ${target} is not a file of the skill`);
      continue;
    }
    if (context.file !== "SKILL.md" && path !== context.file)
      problems.push(
        `${where}: ${target}: a reference file links only out, never to another file of the skill`,
      );
  }
  return problems;
}

/**
 * Lines naming a package by its 3.x name, an `@bunnery/bun-` name, or a
 * line the rename's prose pass would still change (a whole `bun-<x>` in
 * prose). `file` is the path from the repository root, which decides the
 * passes in scope.
 */
export function nameProblems(text: string, file: string): string[] {
  const problems: string[] = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    if (/@kingsleyweb\b|kingsleyweb\/bun-/.test(line))
      problems.push(`${file}:${index + 1}: a 3.x package name`);
    if (/@bunnery\/bun-/.test(line))
      problems.push(`${file}:${index + 1}: "@bunnery/bun-" is no package`);
  });
  const renamed = applyPasses(text, file, ["paths", "names", "prose"]).split(
    "\n",
  );
  lines.forEach((line, index) => {
    if (renamed[index] !== line)
      problems.push(
        `${file}:${index + 1}: the rename would change it to: ${renamed[index]?.trim()}`,
      );
  });
  return problems;
}

/** The marketplace manifest's fields the checks read. */
interface Marketplace {
  name?: unknown;
  owner?: { name?: unknown };
  plugins?: { name?: unknown; source?: unknown }[];
}

/** The plugin manifest's fields the checks read. */
interface PluginManifest {
  name?: unknown;
  version?: unknown;
  description?: unknown;
}

/**
 * What is wrong between the marketplace manifest, the plugin manifest and
 * the repository: the required fields, the entry's name equal to the
 * plugin's, its source inside the repository and holding the plugin, and
 * the plugin's version equal to the packages' (`lerna.json`).
 */
export function manifestProblems(
  repo: string,
  marketplace: Marketplace,
  plugin: PluginManifest,
  pluginDir: string,
  version: string,
): string[] {
  const problems: string[] = [];
  if (typeof marketplace.name !== "string" || marketplace.name === "")
    problems.push("marketplace.json: name is required");
  if (typeof marketplace.owner?.name !== "string")
    problems.push("marketplace.json: owner.name is required");
  const entry = marketplace.plugins?.find(
    (candidate) => candidate.source === `./${pluginDir}`,
  );
  if (entry === undefined)
    problems.push(
      `marketplace.json: no plugin entry with source ./${pluginDir}`,
    );
  else {
    if (entry.name !== plugin.name)
      problems.push(
        `marketplace.json: the entry's name (${String(entry.name)}) differs from plugin.json's (${String(plugin.name)})`,
      );
    if (String(entry.source).includes(".."))
      problems.push("marketplace.json: a relative source must not contain ..");
  }
  for (const candidate of marketplace.plugins ?? [])
    if (
      typeof candidate.source === "string" &&
      !existsSync(join(repo, candidate.source, ".claude-plugin/plugin.json"))
    )
      problems.push(
        `marketplace.json: ${candidate.source} holds no .claude-plugin/plugin.json`,
      );
  if (
    typeof plugin.name !== "string" ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(plugin.name)
  )
    problems.push("plugin.json: name must be kebab-case");
  if (typeof plugin.description !== "string")
    problems.push("plugin.json: description is required");
  if (plugin.version !== version)
    problems.push(
      `plugin.json: version ${String(plugin.version)} differs from the packages' ${version} (lerna.json)`,
    );
  return problems;
}

/** The skill's files, from its folder, for {@link LinkContext.files}. */
export function relativeFiles(skillDir: string, files: readonly string[]) {
  return new Set(files.map((file) => relative(skillDir, file)));
}

/**
 * The source files a reference file's hand-written text cites that do not
 * exist. A citation is an inline-code path: `lib/…` or `__tests__/…` is read
 * from the package's folder, `packages/…`, `examples/…` and `site/…` from the
 * repository root.
 */
export function citationProblems(
  text: string,
  file: string,
  packageDir: string,
  exists: (path: string) => boolean,
): string[] {
  const problems: string[] = [];
  let fenced = false;
  text.split("\n").forEach((line, index) => {
    if (/^\s*(?:`{3,}|~{3,})/.test(line)) {
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    for (const match of line.matchAll(
      /`((?:lib|__tests__|packages|examples|site)\/[\w./@-]+\.(?:tsx?|md|mdx|json))`/g,
    )) {
      const cited = match[1];
      const path = /^(?:lib|__tests__)\//.test(cited)
        ? `${packageDir}/${cited}`
        : cited;
      if (!exists(path))
        problems.push(
          `${file}:${index + 1}: cites ${cited}, which does not exist`,
        );
    }
  });
  return problems;
}

/** How many source citations a reference file's hand-written text makes. */
export function citationCount(text: string): number {
  return [
    ...text.matchAll(
      /`(?:lib|__tests__|packages|examples|site)\/[\w./@-]+\.(?:tsx?|md|mdx|json)`/g,
    ),
  ].length;
}
