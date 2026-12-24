/**
 * The message tooling of @bunnery/ui's UIs, one command per job:
 *
 * - `bun scripts/i18n.ts gen` (`bun run gen:messages`): reads every
 *   `defineMessages()` catalogue each UI's app reaches, and writes, per UI,
 *   `lib/<ui>/browser/messages.gen.ts` (its key union, its text type and
 *   each key's arguments and tags, for the server's checks and a host's
 *   types), `app/<ui>/locales.gen.ts` (a loader per built-in locale, each a
 *   chunk of its own) and `app/<ui>/locales/locale.<tag>.ts` (a locale's
 *   messages: the kit's and the UI's translations merged, or the
 *   pseudo-locales made from English).
 * - `bun scripts/i18n.ts check` (`bun run check:messages`): fails while any
 *   of those files is not what `gen` would write.
 * - `bun scripts/i18n.ts extract` (`bun run i18n:extract`): writes the
 *   translators' English, `app/<ui>/locales/en.json` and
 *   `app/kit/locales/en.json` (flat keys, ICU values), each message's
 *   description beside it in `en.notes.json`.
 * - `bun scripts/i18n.ts lint` (`bun run i18n:check`): fails while an
 *   `en.json` is stale, or a built-in translation (`<locale>.json`) is not
 *   whole, names an argument or a tag English does not have, misses a plural
 *   category of its language, does not parse, or runs past three times its
 *   English length.
 *
 * Each `check` exits 1 naming every problem and the command that fixes it.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import ts from "typescript";
import {
  messageShape,
  PART,
  parseMessage,
} from "../lib/kit/browser/i18n/parse";
import {
  PSEUDO_ACCENTED,
  PSEUDO_MIRRORED,
  pseudoMessage,
} from "../lib/kit/browser/i18n/pseudo";

/** The package's directory. */
export const PACKAGE_DIR = resolve(import.meta.dir, "..");

/** The UIs that have a catalogue, with the name their types take. */
export const UIS = [
  { ui: "jobs", type: "JobsUi" },
  { ui: "security", type: "SecurityUi" },
  { ui: "docs", type: "DocsUi" },
] as const;

/** One message of a catalogue. */
export interface CatalogueMessage {
  /** Its full key, `<namespace>.<key>`. */
  readonly key: string;
  /** Its English. */
  readonly english: string;
  /** Its description, from the JSDoc above it, or `""`. */
  readonly description: string;
  /** The file that declares it, relative to the package. */
  readonly file: string;
}

/** A problem a check found. */
export type Problem = string;

/** The JSDoc text above a property, or `""`. */
function descriptionOf(node: ts.Node, source: ts.SourceFile): string {
  const ranges = ts.getLeadingCommentRanges(source.text, node.pos) ?? [];
  const docs = ranges
    .map((range) => source.text.slice(range.pos, range.end))
    .filter((text) => text.startsWith("/**"));
  const last = docs.at(-1);
  if (last === undefined) return "";
  return last
    .replace(/^\/\*\*|\*\/$/g, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/, "").trim())
    .filter(Boolean)
    .join(" ");
}

/** Every `defineMessages("<namespace>", { … })` in one file. */
export function cataloguesIn(file: string, text: string): CatalogueMessage[] {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const out: CatalogueMessage[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "defineMessages"
    ) {
      const [namespace, messages] = node.arguments;
      if (
        namespace === undefined ||
        !ts.isStringLiteral(namespace) ||
        messages === undefined
      ) {
        throw new Error(
          `${file}: defineMessages() needs a namespace string and an object of messages`,
        );
      }
      let object: ts.Expression = messages;
      while (ts.isAsExpression(object) || ts.isSatisfiesExpression(object)) {
        object = object.expression;
      }
      if (!ts.isObjectLiteralExpression(object)) {
        throw new Error(
          `${file}: defineMessages(${JSON.stringify(namespace.text)}) takes an object literal of messages`,
        );
      }
      for (const property of object.properties) {
        if (
          !ts.isPropertyAssignment(property) ||
          !(
            ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)
          ) ||
          !(
            ts.isStringLiteral(property.initializer) ||
            ts.isNoSubstitutionTemplateLiteral(property.initializer)
          )
        ) {
          throw new Error(
            `${file}: every message of defineMessages(${JSON.stringify(namespace.text)}) is a key and a string literal`,
          );
        }
        out.push({
          key: `${namespace.text}.${property.name.text}`,
          english: property.initializer.text,
          description: descriptionOf(property, source),
          file,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/** The package's own self-reference spellings, mapped to their source. */
function selfReference(specifier: string): string | undefined {
  const manifest = JSON.parse(
    readFileSync(join(PACKAGE_DIR, "package.json"), "utf8"),
  ) as {
    name: string;
    exports: Record<string, { default?: string } | string>;
  };
  if (!specifier.startsWith(`${manifest.name}/`)) return undefined;
  const key = `.${specifier.slice(manifest.name.length)}`;
  const target = manifest.exports[key];
  const path = typeof target === "string" ? target : target?.default;
  return path === undefined ? undefined : join(PACKAGE_DIR, path);
}

/** Resolves a relative or self-referencing import from `from` to a file, or `undefined`. */
function resolveImport(from: string, specifier: string): string | undefined {
  const base = specifier.startsWith(".")
    ? resolve(dirname(from), specifier)
    : selfReference(specifier);
  if (base === undefined) return undefined;
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ]) {
    if (/\.tsx?$/.test(candidate) && existsSync(candidate)) return candidate;
  }
  return undefined;
}

/** Every source file `entries` reach, by static and dynamic imports, inside the package. */
export function reachable(entries: readonly string[]): string[] {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const info = ts.preProcessFile(readFileSync(file, "utf8"), true, true);
    for (const ref of info.importedFiles) {
      const target = resolveImport(file, ref.fileName);
      if (target !== undefined && !seen.has(target)) queue.push(target);
    }
  }
  return [...seen].toSorted();
}

/** A UI's messages: every catalogue its page and mount reach, by key. */
export function uiMessages(ui: string): Map<string, CatalogueMessage> {
  const entries = ["main.tsx", "mount.tsx"]
    .map((name) => join(PACKAGE_DIR, "app", ui, name))
    .filter((file) => existsSync(file));
  const messages = new Map<string, CatalogueMessage>();
  for (const file of reachable(entries)) {
    if (file.includes(`${join("app", ui, "locales")}`)) continue;
    const text = readFileSync(file, "utf8");
    if (!text.includes("defineMessages(")) continue;
    for (const message of cataloguesIn(relative(PACKAGE_DIR, file), text)) {
      const known = messages.get(message.key);
      if (known !== undefined && known.file !== message.file) {
        throw new Error(
          `${message.key} is declared in ${known.file} and in ${message.file}: one namespace per catalogue`,
        );
      }
      messages.set(message.key, message);
    }
  }
  return new Map([...messages].toSorted(([a], [b]) => (a < b ? -1 : 1)));
}

/** The translations a directory holds, `<locale>.json` but `en.json`, by locale. */
function translationsIn(dir: string): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).toSorted()) {
    const match = /^(.+)\.json$/.exec(name);
    if (match === null || match[1] === "en" || name.endsWith(".notes.json")) {
      continue;
    }
    out.set(
      match[1]!,
      JSON.parse(readFileSync(join(dir, name), "utf8")) as Record<
        string,
        string
      >,
    );
  }
  return out;
}

/** The built-in translations a UI has (its own and the kit's), by locale. */
export function builtInLocales(ui: string): string[] {
  const own = translationsIn(join(PACKAGE_DIR, "app", ui, "locales"));
  const kit = translationsIn(join(PACKAGE_DIR, "app", "kit", "locales"));
  return [...new Set([...own.keys(), ...kit.keys()])].toSorted();
}

/** The header every generated file starts with. */
const GENERATED =
  "// Generated by `bun run gen:messages` (scripts/i18n.ts): do not edit.";

/** A TypeScript string literal. */
function literal(value: string): string {
  return JSON.stringify(value);
}

/** `lib/<ui>/browser/messages.gen.ts` for one UI. */
function messagesModule(
  ui: string,
  type: string,
  messages: Map<string, CatalogueMessage>,
  locales: readonly string[],
): string {
  const keys = [...messages.keys()];
  const constant = type.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase();
  const rows = keys.map((key) => {
    const shape = messageShape(parseMessage(messages.get(key)!.english));
    const args = [...shape.args.keys()].toSorted().map(literal).join(", ");
    const tags = [...shape.tags].toSorted().map(literal).join(", ");
    return `  ${literal(key)}: { args: [${args}], tags: [${tags}] },`;
  });
  return `${GENERATED}
/**
 * The ${ui} UI's message keys, read from the \`defineMessages()\`
 * catalogues its app reaches, with each key's arguments and tags for the
 * checks. Browser-safe: types, frozen data and one pure function.
 */
import type { MessageTable } from "../../kit/browser/i18n/check";
import type { UiMessages } from "../../kit/browser/i18n/types";
import { messagesProblems } from "../../kit/browser/i18n/check";

/** Every key of the ${ui} UI's text: what \`messages\` takes for each locale. */
export type ${type}MessageKey =
${keys.length === 0 ? "  never" : keys.map((key) => `  | ${literal(key)}`).join("\n")};

/** The ${ui} UI's text, one message per key, in ICU MessageFormat. */
export type ${type}Text = { readonly [K in ${type}MessageKey]: string };

/** Each key's arguments and tags: a host's message may use these and no others. */
export const ${constant}_MESSAGE_TABLE: MessageTable = Object.freeze({
${rows.join("\n")}
});

/** The languages the ${ui} UI has built in besides English (the pseudo-locales aside). */
export const ${constant}_BUILT_IN_LOCALES: readonly string[] = Object.freeze([${locales.map(literal).join(", ")}]);

/**
 * Every problem of a host's \`messages\` for the ${ui} UI, one sentence each,
 * as the server refuses them at start: a key the UI does not have, a value
 * that is not a non-empty string, ICU that does not parse, and an argument
 * or a tag the English message does not have. An empty array means they
 * are usable, so a host's own test can assert it.
 */
export function checkMessages(messages: UiMessages<${type}MessageKey>): string[] {
  return messagesProblems(messages, ${constant}_MESSAGE_TABLE);
}
`;
}

/** `app/<ui>/locales/locale.<tag>.ts`: a pseudo-locale's messages, made from English. */
function pseudoModule(
  locale: typeof PSEUDO_ACCENTED | typeof PSEUDO_MIRRORED,
  messages: Map<string, CatalogueMessage>,
): string {
  const rows = [...messages.values()].map(
    (message) =>
      `  ${literal(message.key)}: ${literal(pseudoMessage(message.english, locale))},`,
  );
  return `${GENERATED}
/** The ${locale} pseudo-locale's messages, made from English: a test language, offered only when \`locales\` names it or with \`dev: true\`. */
export default {
${rows.join("\n")}
} as Readonly<Record<string, string>>;
`;
}

/** `app/<ui>/locales/locale.<tag>.ts`: a built-in language, the kit's and the UI's translations merged. */
function translationModule(
  ui: string,
  locale: string,
  hasKit: boolean,
  hasOwn: boolean,
): string {
  const imports = [
    hasKit ? `import kit from "../../kit/locales/${locale}.json";` : "",
    hasOwn ? `import own from "./${locale}.json";` : "",
  ].filter(Boolean);
  const spread = [hasKit ? "...kit" : "", hasOwn ? "...own" : ""]
    .filter(Boolean)
    .join(", ");
  return `${GENERATED}
/** The ${ui} UI's ${locale} messages: the kit's translation, then the UI's own. */
${imports.join("\n")}

export default { ${spread} } as Readonly<Record<string, string>>;
`;
}

/** `app/<ui>/locales.gen.ts`: a loader per built-in locale. */
function loadersModule(ui: string, locales: readonly string[]): string {
  const rows = locales.map(
    (locale) =>
      `  ${literal(locale)}: () => import("./locales/locale.${locale}.ts"),`,
  );
  return `${GENERATED}
/**
 * The ${ui} UI's built-in languages, each loaded on demand from a chunk of
 * its own (\`locale.<tag>-<hash>.js\`). English is in the code.
 */
import type { LocaleLoaders } from "../kit/i18n/context";

export const LOCALE_LOADERS: LocaleLoaders = Object.freeze({
${rows.join("\n")}
});
`;
}

/** `text` as `bun fmt` writes it at `path` (relative to the package), so a generated file passes `bun fmt --check`. */
function formatted(path: string, text: string): string {
  const result = Bun.spawnSync({
    cmd: [
      process.execPath,
      "fmt",
      "--no-script",
      `--stdin-filepath=${join(PACKAGE_DIR, path)}`,
    ],
    cwd: PACKAGE_DIR,
    stdin: new TextEncoder().encode(text),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (!result.success) {
    throw new Error(`bun fmt refused ${path}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

/** Every file `gen` writes, by path relative to the package, with its text as `bun fmt` leaves it. */
export function generatedFiles(): Map<string, string> {
  return new Map(
    [...unformattedFiles()].map(([path, text]) => [
      path,
      formatted(path, text),
    ]),
  );
}

/** Every file `gen` writes, before formatting. */
function unformattedFiles(): Map<string, string> {
  const files = new Map<string, string>();
  for (const { ui, type } of UIS) {
    const messages = uiMessages(ui);
    const real = builtInLocales(ui);
    files.set(
      join("lib", ui, "browser", "messages.gen.ts"),
      messagesModule(ui, type, messages, real),
    );
    for (const locale of [PSEUDO_ACCENTED, PSEUDO_MIRRORED] as const) {
      files.set(
        join("app", ui, "locales", `locale.${locale}.ts`),
        pseudoModule(locale, messages),
      );
    }
    for (const locale of real) {
      files.set(
        join("app", ui, "locales", `locale.${locale}.ts`),
        translationModule(
          ui,
          locale,
          existsSync(
            join(PACKAGE_DIR, "app", "kit", "locales", `${locale}.json`),
          ),
          existsSync(join(PACKAGE_DIR, "app", ui, "locales", `${locale}.json`)),
        ),
      );
    }
    files.set(
      join("app", ui, "locales.gen.ts"),
      loadersModule(ui, [PSEUDO_ACCENTED, PSEUDO_MIRRORED, ...real].toSorted()),
    );
  }
  return files;
}

/** The translators' English per catalogue directory: `app/<ui>/locales/en.json` and `app/kit/locales/en.json`, with their notes. */
export function extractedFiles(): Map<string, string> {
  const byDir = new Map<string, Map<string, CatalogueMessage>>();
  for (const { ui } of UIS) {
    for (const message of uiMessages(ui).values()) {
      const dir = message.key.startsWith("kit.")
        ? join("app", "kit", "locales")
        : join("app", message.file.split("/")[1]!, "locales");
      let messages = byDir.get(dir);
      if (messages === undefined) {
        messages = new Map();
        byDir.set(dir, messages);
      }
      messages.set(message.key, message);
    }
  }
  const files = new Map<string, string>();
  const add = (path: string, text: string): void => {
    files.set(path, formatted(path, text));
  };
  for (const [dir, messages] of [...byDir].toSorted(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    const sorted = [...messages.values()].toSorted((a, b) =>
      a.key < b.key ? -1 : 1,
    );
    add(
      join(dir, "en.json"),
      `${JSON.stringify(Object.fromEntries(sorted.map((m) => [m.key, m.english])), null, 2)}\n`,
    );
    add(
      join(dir, "en.notes.json"),
      `${JSON.stringify(Object.fromEntries(sorted.map((m) => [m.key, m.description])), null, 2)}\n`,
    );
  }
  return files;
}

/** The plural categories a plural or ordinal of `locale` must cover. */
function pluralCategories(locale: string, ordinal: boolean): string[] {
  return new Intl.PluralRules(locale, {
    type: ordinal ? "ordinal" : "cardinal",
  }).resolvedOptions().pluralCategories;
}

/** What is wrong with a built-in `translation` of `english` in `locale`. */
export function translationProblems(
  locale: string,
  key: string,
  english: string,
  translation: unknown,
): Problem[] {
  const where = `${locale} ${key}`;
  if (typeof translation !== "string" || translation.trim() === "") {
    return [`${where}: missing or empty`];
  }
  let parts;
  try {
    parts = parseMessage(translation);
  } catch (error) {
    return [`${where}: ${(error as Error).message}`];
  }
  const problems: Problem[] = [];
  const wanted = messageShape(parseMessage(english));
  const shape = messageShape(parts);
  for (const name of shape.args.keys()) {
    if (!wanted.args.has(name)) {
      problems.push(`${where}: {${name}} is not an argument of the English`);
    }
  }
  for (const name of wanted.args.keys()) {
    if (!shape.args.has(name)) {
      problems.push(`${where}: {${name}} of the English is missing`);
    }
  }
  for (const name of shape.tags) {
    if (!wanted.tags.has(name)) {
      problems.push(`${where}: <${name}> is not a tag of the English`);
    }
  }
  for (const name of wanted.tags) {
    if (!shape.tags.has(name)) {
      problems.push(`${where}: <${name}> of the English is missing`);
    }
  }
  const visit = (list: typeof parts): void => {
    for (const part of list) {
      if (part.kind === PART.plural || part.kind === PART.selectordinal) {
        const needed = pluralCategories(
          locale,
          part.kind === PART.selectordinal,
        );
        const has = new Set(part.branches!.keys());
        const missing = needed.filter((category) => !has.has(category));
        if (missing.length > 0) {
          problems.push(
            `${where}: {${part.text}} has no ${missing.join(", ")} branch, which ${locale} uses`,
          );
        }
      }
      for (const branch of part.branches?.values() ?? []) visit(branch);
      if (part.children !== null) visit(part.children);
    }
  };
  visit(parts);
  if (translation.length > english.length * 3 + 10) {
    problems.push(
      `${where}: ${translation.length} characters, past three times the English (${english.length})`,
    );
  }
  return problems;
}

/** The problems of every built-in translation. */
export function translationsProblems(): Problem[] {
  const english = new Map<string, string>();
  for (const { ui } of UIS) {
    for (const message of uiMessages(ui).values()) {
      english.set(message.key, message.english);
    }
  }
  const problems: Problem[] = [];
  const dirs = [
    join(PACKAGE_DIR, "app", "kit", "locales"),
    ...UIS.map(({ ui }) => join(PACKAGE_DIR, "app", ui, "locales")),
  ];
  for (const dir of dirs) {
    const prefix = dir.endsWith(join("kit", "locales"))
      ? "kit."
      : `${dir.split("/").at(-2)}.`;
    for (const [locale, messages] of translationsIn(dir)) {
      for (const key of Object.keys(messages)) {
        if (!english.has(key)) {
          problems.push(
            `${locale} ${key}: there is no English message with this key`,
          );
        }
      }
      for (const [key, value] of english) {
        if (!key.startsWith(prefix)) continue;
        problems.push(
          ...translationProblems(locale, key, value, messages[key]),
        );
      }
    }
  }
  return problems;
}

/** The files of `expected` whose text on disk differs. */
function stale(expected: Map<string, string>): string[] {
  return [...expected]
    .filter(([path, text]) => {
      const file = join(PACKAGE_DIR, path);
      return !existsSync(file) || readFileSync(file, "utf8") !== text;
    })
    .map(([path]) => path);
}

/** Writes every file of `files`. */
function write(files: Map<string, string>): void {
  for (const [path, text] of files) {
    mkdirSync(dirname(join(PACKAGE_DIR, path)), { recursive: true });
    writeFileSync(join(PACKAGE_DIR, path), text);
  }
}

if (import.meta.main) {
  const command = process.argv[2];
  const report = (problems: readonly string[], fix: string): void => {
    if (problems.length === 0) return;
    for (const problem of problems) process.stderr.write(`${problem}\n`);
    process.stderr.write(`\n${problems.length} problem(s). ${fix}\n`);
    process.exitCode = 1;
  };
  switch (command) {
    case "gen":
      write(generatedFiles());
      break;
    case "check":
      report(
        stale(generatedFiles()).map((path) => `${path} is stale`),
        "Run `bun run gen:messages` and commit the files.",
      );
      break;
    case "extract":
      write(extractedFiles());
      break;
    case "lint":
      report(
        [
          ...stale(extractedFiles()).map((path) => `${path} is stale`),
          ...translationsProblems(),
        ],
        "Run `bun run i18n:extract` for a stale English file; fix the translations named.",
      );
      break;
    default:
      process.stderr.write(
        "usage: bun scripts/i18n.ts gen | check | extract | lint\n",
      );
      process.exitCode = 2;
  }
}
