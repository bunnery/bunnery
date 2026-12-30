/**
 * The strict-types ratchet: no `any`, no type assertion and no `unknown`
 * outside a few allowed places in the shipped code (every package's `lib/`
 * and @bunnery/ui's `app/`), and no implicit `any` reaching a value (the five
 * `no-unsafe-*` rules).
 *
 * One definition, here, of:
 *
 * - **the rules** ({@link ruleSettings}): written into the root
 *   `bunfig.toml` between the `strict-types rules` markers, so the editor and
 *   every `bun lint` report them in shipped code;
 * - **the known list**, `scripts/strict-types/known.json`: per file, the
 *   findings it still has, by kind. The generated `strict-types known`
 *   block in `bunfig.toml` turns each kind off (the `no-unsafe-*` ones back
 *   to the warnings they were) for the files listed under it. It only
 *   shrinks: `--write` lowers counts and drops clean files, and refuses to
 *   add a file or raise a count;
 * - **the exceptions**, `scripts/strict-types/exceptions.json`: the reviewed
 *   disable directives, each a file, a rule, a count and the reason its
 *   directives give.
 *
 * `scripts/__tests__/strictTypes.test.ts` holds the tree to all three.
 *
 * ```bash
 * bun scripts/strict-types.ts            # compare the tree with the lists; exit 1 on any difference
 * bun scripts/strict-types.ts --write    # lower known.json to the tree and rewrite both bunfig blocks
 * bun scripts/strict-types.ts --summary  # the counts by package and kind
 * bun scripts/strict-types.ts --seed     # record the tree as it is: for a change to the rules alone
 * ```
 *
 * The counter runs `bun lint` over the shipped code with every rule forced
 * on through `--rule` (which wins over the known block), once for the
 * packages whose untyped jobs keep `unknown` (@bunnery/jobs and @bunnery/nest)
 * and once for the rest.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import process from "node:process";
import ts from "typescript";

/** The repository root. */
export const ROOT = resolve(import.meta.dir, "..");

/** The known list, relative to the root. */
export const KNOWN_PATH = "scripts/strict-types/known.json";

/**
 * The declaration budget, relative to the root: per source file, the `any`
 * and `unknown` its emitted declarations carry by inference (no keyword in
 * the source for the lint to see), which consumer-check's `LOOSE` scan
 * accepts until the file's part types them. Shrink-only, like known.json.
 */
export const DECLARATIONS_PATH = "scripts/strict-types/declarations.json";

/** The reviewed exceptions, relative to the root. */
export const EXCEPTIONS_PATH = "scripts/strict-types/exceptions.json";

/** The shipped code: what the rules apply to. */
export const SHIPPED_GLOBS = ["packages/*/lib/**", "packages/ui/app/**"];

/** The packages where an untyped job's `unknown` defaults are allowed. */
export const JOB_PACKAGES = ["jobs", "nest"];

/** Their shipped code, which gets the selector with the job-default clause. */
export const JOB_GLOBS = JOB_PACKAGES.map((name) => `packages/${name}/lib/**`);

/** What the ratchet counts, one key of known.json each, in this order. */
export const KINDS = [
  "any",
  "assertion",
  "unknown",
  "unsafe-argument",
  "unsafe-assignment",
  "unsafe-call",
  "unsafe-member-access",
  "unsafe-return",
] as const;

/** One counted kind. */
export type Kind = (typeof KINDS)[number];

/** The lint rule behind each kind. */
export const RULES = {
  any: "@typescript-eslint/no-explicit-any",
  assertion: "@typescript-eslint/consistent-type-assertions",
  unknown: "no-restricted-syntax",
  "unsafe-argument": "@typescript-eslint/no-unsafe-argument",
  "unsafe-assignment": "@typescript-eslint/no-unsafe-assignment",
  "unsafe-call": "@typescript-eslint/no-unsafe-call",
  "unsafe-member-access": "@typescript-eslint/no-unsafe-member-access",
  "unsafe-return": "@typescript-eslint/no-unsafe-return",
} as const satisfies Record<Kind, string>;

/** The kind a rule id counts as, if any. */
export function kindOfRule(rule: string): Kind | undefined {
  return KINDS.find((kind) => RULES[kind] === rule);
}

/** What a listed file's kind is set to in the known block: the three new rules off, the `no-unsafe-*` back to the warnings they were before the ratchet. */
function knownSeverity(kind: Kind): "off" | "warn" {
  return kind.startsWith("unsafe-") ? "warn" : "off";
}

/** The names a reader may have: alone, or followed by a capital. */
const READER = "/^(read|parse|decode|validate|check|coerce)($|[A-Z])/";

/** The type parameters whose `unknown` default is an untyped job's, in @bunnery/jobs and @bunnery/nest. */
export const JOB_DEFAULT_NAMES = [
  "TData",
  "TResult",
  "TArgs",
  "TAdHocResult",
  "TQueueData",
  "TQueueResult",
  "TToHandler",
  "TFromHandler",
  "TChildren",
];

/**
 * Where `unknown` is allowed: each an esquery selector whose subject is the
 * allowed `TSUnknownKeyword`. {@link looseTypes} implements the same list
 * over TypeScript's own syntax tree, for declarations.
 */
export const UNKNOWN_ALLOWED: readonly { what: string; selector: string }[] = [
  {
    what: "the input of a type guard or assertion function (`v is T`, `asserts v is T`)",
    selector:
      ":matches(:function, TSEmptyBodyFunctionExpression, TSMethodSignature, TSFunctionType, TSDeclareFunction)[returnType.typeAnnotation.type='TSTypePredicate'] > Identifier > TSTypeAnnotation > TSUnknownKeyword",
  },
  {
    what: "a caught error (`catch (error: unknown)`)",
    selector: "CatchClause > Identifier > TSTypeAnnotation > TSUnknownKeyword",
  },
  {
    what: "a rejection reason, in a callback passed straight to `.catch()` or `.then()`",
    selector:
      "CallExpression[callee.property.name=/^(catch|then)$/] > :function > Identifier > TSTypeAnnotation > TSUnknownKeyword",
  },
  {
    what: `the input of a reader: a function, method, property or binding named ${READER} that returns something other than void, boolean, undefined, never, any or unknown`,
    selector: `:matches(FunctionDeclaration[id.name=${READER}], TSDeclareFunction[id.name=${READER}], :matches(VariableDeclarator[id.name=${READER}], Property[key.name=${READER}], PropertyDefinition[key.name=${READER}], MethodDefinition[key.name=${READER}], TSAbstractMethodDefinition[key.name=${READER}]) > :matches(:function, TSEmptyBodyFunctionExpression), TSMethodSignature[key.name=${READER}], :matches(TSPropertySignature[key.name=${READER}], PropertyDefinition[key.name=${READER}], Identifier[name=${READER}]) > TSTypeAnnotation > TSFunctionType)[returnType]:not([returnType.typeAnnotation.type=/^TS(Void|Unknown|Any|Boolean|Undefined|Never)Keyword$/]) > Identifier > TSTypeAnnotation > TSUnknownKeyword`,
  },
  {
    what: "a rest-tuple constraint (`TArgs extends unknown[]`, `TArgs extends readonly unknown[]`)",
    selector:
      ":matches(TSTypeParameter > TSArrayType.constraint > TSUnknownKeyword.elementType, TSTypeParameter > TSTypeOperator.constraint > TSArrayType.typeAnnotation > TSUnknownKeyword.elementType)",
  },
  {
    what: "a type argument of a Standard Schema (`StandardSchemaV1<TData, unknown>`): the side a caller does not read, which any schema may have",
    selector:
      "TSTypeReference[typeName.name='StandardSchemaV1'] > TSTypeParameterInstantiation > TSUnknownKeyword",
  },
  {
    what: "type-level computation: anywhere inside a conditional type, a mapped type or an `infer`",
    selector:
      ":matches(TSConditionalType TSUnknownKeyword, TSMappedType TSUnknownKeyword, TSInferType TSUnknownKeyword)",
  },
];

/** The clause for @bunnery/jobs and @bunnery/nest alone: an untyped job's `unknown` defaults. */
export const JOB_DEFAULT_ALLOWED = {
  what: `the default of an untyped job's type parameter (${JOB_DEFAULT_NAMES.join(", ")}), or a type inside it, in @bunnery/jobs and @bunnery/nest`,
  selector: `:matches(TSTypeParameter[name.name=/^(${JOB_DEFAULT_NAMES.join("|")})$/] > TSUnknownKeyword.default, TSTypeParameter[name.name=/^(${JOB_DEFAULT_NAMES.join("|")})$/] > .default TSUnknownKeyword)`,
};

/** The `no-restricted-syntax` selector: every `unknown` outside the allowed places. */
export function unknownSelector(jobs: boolean): string {
  const allowed = jobs
    ? [...UNKNOWN_ALLOWED, JOB_DEFAULT_ALLOWED]
    : UNKNOWN_ALLOWED;
  return `TSUnknownKeyword:not(:matches(${allowed.map((clause) => clause.selector).join(", ")}))`;
}

/** The message a reported `unknown` carries. */
export const UNKNOWN_MESSAGE =
  "`unknown` in shipped code: give the value its real type or a generic. It is allowed only as a type guard's or reader's input (`read*`, `parse*`, `decode*`, `validate*`, `check*`, `coerce*`), a caught error or rejection reason, a rest-tuple constraint, a type argument of `StandardSchemaV1`, inside a conditional or mapped type, and for an untyped job's defaults in @bunnery/jobs and @bunnery/nest.";

/** A rule option's value: what the rules here need of TOML and JSON. */
type OptionValue = string | boolean;

/** One rule as the shipped-code override sets it. */
export interface RuleSetting {
  /** The rule id. */
  rule: string;
  /** Its options object, when it takes one. */
  options?: Readonly<Record<string, OptionValue>>;
}

/** The rules the shipped code gets, in the order they are written; `jobs` for @bunnery/jobs and @bunnery/nest. */
export function ruleSettings(jobs: boolean): RuleSetting[] {
  return [
    { rule: RULES.any },
    { rule: RULES.assertion, options: { assertionStyle: "never" } },
    {
      rule: RULES.unknown,
      options: { selector: unknownSelector(jobs), message: UNKNOWN_MESSAGE },
    },
    { rule: RULES["unsafe-argument"] },
    { rule: RULES["unsafe-assignment"] },
    { rule: RULES["unsafe-call"] },
    { rule: RULES["unsafe-member-access"] },
    { rule: RULES["unsafe-return"] },
    {
      rule: "@typescript-eslint/ban-ts-comment",
      options: { "ts-expect-error": true, "ts-ignore": true },
    },
  ];
}

/** A TOML (and JSON) string literal. */
function quoted(text: string): string {
  return JSON.stringify(text);
}

/** The width `bun fmt` keeps a TOML value on one line within. */
const TOML_WIDTH = 80;

/** One rule's TOML value: `"error"`, or `["error", { … }]`, broken over lines as `bun fmt` breaks it. */
function tomlRule(setting: RuleSetting): string {
  if (!setting.options) return `${quoted(setting.rule)} = "error"`;
  const options = Object.entries(setting.options)
    .map(
      ([key, value]) =>
        `${quoted(key)} = ${typeof value === "string" ? quoted(value) : String(value)}`,
    )
    .join(", ");
  const line = `${quoted(setting.rule)} = ["error", { ${options} }]`;
  if (line.length <= TOML_WIDTH) return line;
  return `${quoted(setting.rule)} = [\n  "error",\n  { ${options} },\n]`;
}

/** One rule as `bun lint --rule` takes it: a JSON object of one key. */
export function cliRule(setting: RuleSetting): string {
  const value = setting.options ? ["error", setting.options] : "error";
  return JSON.stringify({ [setting.rule]: value });
}

/** The marker lines of the two generated blocks. */
export const MARKERS = {
  rules: {
    begin:
      "# BEGIN strict-types rules (generated: bun scripts/strict-types.ts --write)",
    end: "# END strict-types rules",
  },
  known: {
    begin:
      "# BEGIN strict-types known (generated: bun scripts/strict-types.ts --write)",
    end: "# END strict-types known",
  },
} as const;

/** The `files = [...]` line, or one line per file when it does not fit, as `bun fmt` writes it. */
function tomlFiles(files: readonly string[]): string[] {
  const line = `files = [${files.map(quoted).join(", ")}]`;
  if (line.length <= TOML_WIDTH) return [line];
  return ["files = [", ...files.map((file) => `  ${quoted(file)},`), "]"];
}

/** The generated rules block, markers included. */
export function rulesBlock(): string {
  const lines = [
    MARKERS.rules.begin,
    "# The strict-types rules in shipped code: no `any`, no type assertion (`as const` is",
    "# fine), no `unknown` outside the allowed places, no implicit `any` (`no-unsafe-*`),",
    "# no `@ts-ignore` or `@ts-expect-error`. Defined in scripts/strict-types.ts.",
    "[[lint.overrides]]",
    ...tomlFiles(SHIPPED_GLOBS),
    "[lint.overrides.rules]",
    ...ruleSettings(false).map(tomlRule),
    "",
    "# @bunnery/jobs and @bunnery/nest: an untyped job's `unknown` defaults are allowed too.",
    "[[lint.overrides]]",
    ...tomlFiles(JOB_GLOBS),
    "[lint.overrides.rules]",
    ...ruleSettings(true)
      .filter((setting) => setting.rule === RULES.unknown)
      .map(tomlRule),
    MARKERS.rules.end,
  ];
  return lines.join("\n");
}

/** Per file, the findings of each kind it still has; only kinds above zero. */
export type FileCounts = Partial<Record<Kind, number>>;

/** File path (relative to the root, `/`-separated) to its counts. */
export type Counts = Map<string, FileCounts>;

/** The generated known block, markers included, for a known list. */
export function knownBlock(known: Counts): string {
  const lines = [
    MARKERS.known.begin,
    `# The files ${KNOWN_PATH} still lists: each kind they have is off (the`,
    "# no-unsafe-* rules warn, as before the ratchet). A file leaves a list when it is clean.",
  ];
  for (const kind of KINDS) {
    const files = sortedFiles(known).filter(
      (file) => (known.get(file)?.[kind] ?? 0) > 0,
    );
    if (files.length === 0) continue;
    lines.push(
      "[[lint.overrides]]",
      ...tomlFiles(files),
      "[lint.overrides.rules]",
      `${quoted(RULES[kind])} = ${quoted(knownSeverity(kind))}`,
    );
  }
  lines.push(MARKERS.known.end);
  return lines.join("\n");
}

/** The text between (and including) a block's markers in `bunfig.toml`, or undefined when absent. */
export function readBlock(
  bunfig: string,
  markers: { begin: string; end: string },
): string | undefined {
  const start = bunfig.indexOf(markers.begin);
  if (start === -1) return undefined;
  const end = bunfig.indexOf(markers.end, start);
  if (end === -1) return undefined;
  return bunfig.slice(start, end + markers.end.length);
}

/** `bunfig.toml` with both blocks replaced (or, when absent, inserted before `[fmt]`, each followed by a blank line). */
export function withBlocks(bunfig: string, known: Counts): string {
  let text = bunfig;
  for (const [markers, block] of [
    [MARKERS.rules, rulesBlock()],
    [MARKERS.known, knownBlock(known)],
  ] as const) {
    const current = readBlock(text, markers);
    if (current !== undefined) {
      text = text.replace(current, () => block);
      continue;
    }
    const at = text.indexOf("\n[fmt]");
    if (at === -1)
      throw new Error(
        "bunfig.toml has no [fmt] table to insert the strict-types blocks before",
      );
    text = `${text.slice(0, at + 1)}${block}\n\n${text.slice(at + 1)}`;
  }
  return text;
}

/** The files of a count map, sorted by code unit. */
function sortedFiles(counts: Counts): string[] {
  return [...counts.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** known.json's text: one line per file, sorted, kinds in {@link KINDS} order. */
export function formatKnown(known: Counts): string {
  const lines = sortedFiles(known).map((file) => {
    const counts = known.get(file) ?? {};
    const fields = KINDS.filter((kind) => (counts[kind] ?? 0) > 0).map(
      (kind) => `${quoted(kind)}: ${counts[kind] ?? 0}`,
    );
    return `  ${quoted(file)}: { ${fields.join(", ")} }`;
  });
  return lines.length === 0 ? "{}\n" : `{\n${lines.join(",\n")}\n}\n`;
}

/** Whether a value is a positive whole number. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/**
 * Reads known.json's parsed value: an object of file to an object of kind to
 * a positive count.
 *
 * @throws {TypeError} naming the first entry that is not.
 */
export function readKnown(value: unknown): Counts {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError(`${KNOWN_PATH}: not an object of files`);
  const known: Counts = new Map();
  for (const [file, entry] of Object.entries(value)) {
    known.set(file, readFileCounts(entry, file));
  }
  return known;
}

/** Reads one file's counts. */
function readFileCounts(value: unknown, file: string): FileCounts {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError(`${KNOWN_PATH}: ${file} is not an object of counts`);
  const counts: FileCounts = {};
  for (const [key, count] of Object.entries(value)) {
    const kind = KINDS.find((k) => k === key);
    if (kind === undefined)
      throw new TypeError(
        `${KNOWN_PATH}: ${file} has an unknown kind ${quoted(key)}`,
      );
    if (!isCount(count))
      throw new TypeError(
        `${KNOWN_PATH}: ${file} ${key} is not a positive count`,
      );
    counts[kind] = count;
  }
  return counts;
}

/** One reviewed exception: the directives in one file that silence one rule for one reason. */
export interface Exception {
  /** The file, relative to the root. */
  file: string;
  /** The rule id the directives name. */
  rule: string;
  /** How many findings they silence. */
  count: number;
  /** The reason, exactly as each directive gives it after `--`. */
  reason: string;
}

/**
 * Reads exceptions.json's parsed value: a list of {@link Exception}s.
 *
 * @throws {TypeError} naming the first entry that is not one.
 */
export function readExceptions(value: unknown): Exception[] {
  if (!Array.isArray(value))
    throw new TypeError(`${EXCEPTIONS_PATH}: not a list of exceptions`);
  return value.map((entry, index) => readException(entry, index));
}

/** Reads one exception. */
function readException(value: unknown, index: number): Exception {
  const where = `${EXCEPTIONS_PATH} entry ${index}`;
  if (typeof value !== "object" || value === null)
    throw new TypeError(`${where}: not an object`);
  if (!("file" in value) || typeof value.file !== "string")
    throw new TypeError(`${where}: no file`);
  if (
    !("rule" in value) ||
    typeof value.rule !== "string" ||
    kindOfRule(value.rule) === undefined
  )
    throw new TypeError(`${where}: no rule of the ratchet`);
  if (!("count" in value) || !isCount(value.count))
    throw new TypeError(`${where}: no positive count`);
  if (
    !("reason" in value) ||
    typeof value.reason !== "string" ||
    value.reason.trim() === ""
  )
    throw new TypeError(`${where}: no reason`);
  return {
    file: value.file,
    rule: value.rule,
    count: value.count,
    reason: value.reason,
  };
}

/** One finding of a counted rule. */
export interface Finding {
  /** The file, relative to the base, `/`-separated. */
  file: string;
  /** 1-based line. */
  line: number;
  /** 1-based column. */
  column: number;
  /** What it counts as. */
  kind: Kind;
  /** The rule's message. */
  message: string;
  /** For a finding a directive silences, the directive's reason (empty when it gives none). */
  justification?: string;
}

/** Everything one count produced. */
export interface Scan {
  /** The findings no directive silences. */
  findings: Finding[];
  /** The findings a disable directive silences. */
  suppressed: Finding[];
}

/** What to lint and how, for {@link lintScan}. */
export interface LintTarget {
  /** Where `bun lint` runs (its config is found from here up). */
  cwd: string;
  /** What finding paths are made relative to. */
  base: string;
  /** Files or directories, relative to `cwd` or absolute. */
  paths: string[];
  /** Whether the job-default clause applies. */
  jobs: boolean;
  /** Lint ignored files too (`--no-ignore`): the fixtures are ignored by the normal lint. */
  noIgnore?: boolean;
  /** `bun lint`'s threads; one per core by default. The test passes fewer, so the suite's timing tests beside it keep their cores. */
  threads?: number;
}

/** A finding as `bun lint --format=json` reports one. */
interface LintMessage {
  ruleId: string;
  fatal: boolean;
  line: number;
  column: number;
  message: string;
  justification?: string;
}

/** One file of `bun lint --format=json`. */
interface LintFile {
  filePath: string;
  messages: LintMessage[];
  suppressed: LintMessage[];
}

/**
 * Reads `bun lint --format=json`'s parsed output.
 *
 * @throws {TypeError} when it is not that shape.
 */
export function readLintReport(value: unknown): LintFile[] {
  if (!Array.isArray(value))
    throw new TypeError("bun lint: the report is not a list");
  return value.map((entry) => readLintFile(entry));
}

/** Reads one file of the report. */
function readLintFile(value: unknown): LintFile {
  if (
    typeof value !== "object" ||
    value === null ||
    !("filePath" in value) ||
    typeof value.filePath !== "string" ||
    !("messages" in value) ||
    !Array.isArray(value.messages)
  )
    throw new TypeError("bun lint: a report entry has no filePath or messages");
  const suppressed =
    "suppressedMessages" in value && Array.isArray(value.suppressedMessages)
      ? value.suppressedMessages
      : [];
  return {
    filePath: value.filePath,
    messages: value.messages.flatMap((message) => readLintMessage(message)),
    suppressed: suppressed.flatMap((message) => readLintMessage(message)),
  };
}

/** Reads one message; one without a rule (an unused directive, a parse error) has an empty rule id. */
function readLintMessage(value: unknown): LintMessage[] {
  if (typeof value !== "object" || value === null) return [];
  const ruleId =
    "ruleId" in value && typeof value.ruleId === "string" ? value.ruleId : "";
  const line =
    "line" in value && typeof value.line === "number" ? value.line : 0;
  const column =
    "column" in value && typeof value.column === "number" ? value.column : 0;
  const message =
    "message" in value && typeof value.message === "string"
      ? value.message
      : "";
  let justification: string | undefined;
  if ("suppressions" in value && Array.isArray(value.suppressions)) {
    justification = value.suppressions
      .map((suppression) => readJustification(suppression))
      .join("; ");
  }
  const fatal = "fatal" in value && value.fatal === true;
  return [{ ruleId, fatal, line, column, message, justification }];
}

/** Reads a suppression's reason. */
function readJustification(value: unknown): string {
  if (typeof value !== "object" || value === null) return "";
  return "justification" in value && typeof value.justification === "string"
    ? value.justification.trim()
    : "";
}

/** A path relative to a base, `/`-separated. */
function relativePath(base: string, file: string): string {
  return relative(base, file).split(sep).join("/");
}

/**
 * Lints `target.paths` with every rule of the ratchet forced on, and returns
 * its findings. A file `bun lint` cannot parse, or a run that reports
 * nothing, throws: a count that silently missed files would read as clean.
 */
export async function lintScan(target: LintTarget): Promise<Scan> {
  const cmd = [
    "bun",
    "lint",
    "--no-script",
    "--format=json",
    ...(target.noIgnore ? ["--no-ignore"] : []),
    ...(target.threads === undefined ? [] : [`--threads=${target.threads}`]),
    ...ruleSettings(target.jobs).flatMap((setting) => [
      "--rule",
      cliRule(setting),
    ]),
    ...target.paths,
  ];
  const proc = Bun.spawn({
    cmd,
    cwd: target.cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const code = await proc.exited;
  if (!out.trim().startsWith("["))
    throw new Error(
      `bun lint (exit ${code}) printed no report:\n${err}${out}`.trim(),
    );
  const scan: Scan = { findings: [], suppressed: [] };
  for (const file of readLintReport(JSON.parse(out))) {
    const path = relativePath(target.base, file.filePath);
    const fatal = file.messages.find((message) => message.fatal);
    if (fatal)
      throw new Error(
        `bun lint could not read ${path}:${fatal.line}: ${fatal.message}`,
      );
    for (const [list, into] of [
      [file.messages, scan.findings],
      [file.suppressed, scan.suppressed],
    ] as const) {
      for (const message of list) {
        const kind = kindOfRule(message.ruleId);
        if (kind === undefined) continue;
        into.push({
          file: path,
          line: message.line,
          column: message.column,
          kind,
          message: message.message,
          ...(list === file.suppressed
            ? { justification: message.justification ?? "" }
            : {}),
        });
      }
    }
  }
  return scan;
}

/** The shipped directories under a root: `[rest, jobs]`, relative to it. */
export function shippedPaths(root: string): { rest: string[]; jobs: string[] } {
  const rest: string[] = [];
  const jobs: string[] = [];
  const packages = readdirSync(join(root, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const name of packages) {
    const dirs = [
      `packages/${name}/lib`,
      ...(name === "ui" ? ["packages/ui/app"] : []),
    ];
    for (const dir of dirs) {
      if (!existsSync(join(root, dir))) continue;
      (JOB_PACKAGES.includes(name) ? jobs : rest).push(dir);
    }
  }
  return { rest, jobs };
}

/** Counts the shipped code under a root: both lint runs, merged, each with `threads` threads (one per core by default). */
export async function scanShipped(
  root = ROOT,
  threads?: number,
): Promise<Scan> {
  const { rest, jobs } = shippedPaths(root);
  const scans = await Promise.all([
    lintScan({ cwd: root, base: root, paths: rest, jobs: false, threads }),
    lintScan({ cwd: root, base: root, paths: jobs, jobs: true, threads }),
  ]);
  return {
    findings: scans.flatMap((scan) => scan.findings),
    suppressed: scans.flatMap((scan) => scan.suppressed),
  };
}

/** Findings counted per file and kind. */
export function countFindings(findings: readonly Finding[]): Counts {
  const counts: Counts = new Map();
  for (const finding of findings) {
    const file = counts.get(finding.file) ?? {};
    file[finding.kind] = (file[finding.kind] ?? 0) + 1;
    counts.set(finding.file, file);
  }
  return counts;
}

/** Which check of the test a problem belongs to. */
export type ProblemCase =
  | "block" // 1: a bunfig block differs from what known.json generates
  | "count" // 2: a listed file's count differs from its findings
  | "unlisted" // 3: an unlisted shipped file has findings
  | "grew" // 4: known.json has a file or a count origin/develop's does not
  | "directive" // 5: a disable directive is not exactly an exception
  | "missing"; // 6: a listed file does not exist

/** One difference between the tree and the lists. */
export interface Problem {
  /** The check it fails. */
  case: ProblemCase;
  /** What to do about it, naming the file. */
  message: string;
}

/** A finding as `file:line:column message`. */
function describeFinding(finding: Finding): string {
  return `${finding.file}:${finding.line}:${finding.column} [${finding.kind}] ${finding.message}`;
}

/**
 * Checks 2 and 3: every listed file has exactly its counts, and every other
 * file none.
 */
export function compareCounts(scan: Scan, known: Counts): Problem[] {
  const problems: Problem[] = [];
  const counts = countFindings(scan.findings);
  for (const file of sortedFiles(new Map([...known, ...counts]))) {
    const listed = known.get(file);
    const found = counts.get(file) ?? {};
    if (listed === undefined) {
      const findings = scan.findings.filter((finding) => finding.file === file);
      problems.push({
        case: "unlisted",
        message: `${file} is not in ${KNOWN_PATH}, so it must stay clean; fix:\n${findings.map((finding) => `  ${describeFinding(finding)}`).join("\n")}`,
      });
      continue;
    }
    for (const kind of KINDS) {
      const want = listed[kind] ?? 0;
      const have = found[kind] ?? 0;
      if (have === want) continue;
      if (have < want) {
        problems.push({
          case: "count",
          message: `${file} has ${have} ${kind}, ${KNOWN_PATH} says ${want}: lower it to ${have}, or delete its line when the file is clean (bun scripts/strict-types.ts --write)`,
        });
      } else {
        const findings = scan.findings.filter(
          (finding) => finding.file === file && finding.kind === kind,
        );
        problems.push({
          case: "count",
          message: `${file} has ${have} ${kind}, more than the ${want} ${KNOWN_PATH} allows; the new ones are among:\n${findings.map((finding) => `  ${describeFinding(finding)}`).join("\n")}`,
        });
      }
    }
  }
  return problems;
}

/** Check 4: no file and no count beyond the base's known list. */
export function compareGrowth(known: Counts, base: Counts): Problem[] {
  const problems: Problem[] = [];
  for (const file of sortedFiles(known)) {
    const was = base.get(file);
    if (was === undefined) {
      problems.push({
        case: "grew",
        message: `${file} is new in ${KNOWN_PATH}: the list only shrinks, so fix its findings instead`,
      });
      continue;
    }
    for (const kind of KINDS) {
      const now = known.get(file)?.[kind] ?? 0;
      const then = was[kind] ?? 0;
      if (now > then)
        problems.push({
          case: "grew",
          message: `${file} ${kind} grew from ${then} to ${now} in ${KNOWN_PATH}: fix the new findings instead`,
        });
    }
  }
  return problems;
}

/** Check 5: the directives that silence a rule of the ratchet are exactly the exceptions. */
export function compareExceptions(
  suppressed: readonly Finding[],
  exceptions: readonly Exception[],
): Problem[] {
  const problems: Problem[] = [];
  const groups = new Map<
    string,
    { file: string; rule: string; reason: string; findings: Finding[] }
  >();
  for (const finding of suppressed) {
    const rule = RULES[finding.kind];
    const reason = finding.justification ?? "";
    const key = JSON.stringify([finding.file, rule, reason]);
    const group = groups.get(key) ?? {
      file: finding.file,
      rule,
      reason,
      findings: [],
    };
    group.findings.push(finding);
    groups.set(key, group);
  }
  const listed = new Set<string>();
  for (const exception of exceptions) {
    const key = JSON.stringify([
      exception.file,
      exception.rule,
      exception.reason,
    ]);
    listed.add(key);
    const count = groups.get(key)?.findings.length ?? 0;
    if (count !== exception.count)
      problems.push({
        case: "directive",
        message: `${EXCEPTIONS_PATH}: ${exception.file} ${exception.rule} (${quoted(exception.reason)}) says ${exception.count}, its directives silence ${count}`,
      });
  }
  for (const [key, group] of groups) {
    if (listed.has(key)) continue;
    problems.push({
      case: "directive",
      message:
        group.reason === ""
          ? `${group.file}: a directive silences ${group.rule} with no reason; give it one after \`--\` and list it in ${EXCEPTIONS_PATH}, or fix the code:\n${group.findings.map((finding) => `  ${describeFinding(finding)}`).join("\n")}`
          : `${group.file}: directives silence ${group.rule} ${group.findings.length} time(s) for ${quoted(group.reason)}, which ${EXCEPTIONS_PATH} does not list; fix the code, or have the exception reviewed:\n${group.findings.map((finding) => `  ${describeFinding(finding)}`).join("\n")}`,
    });
  }
  return problems;
}

/** Check 1: both bunfig blocks are what the script generates from the known list. */
export function compareBlocks(bunfig: string, known: Counts): Problem[] {
  const problems: Problem[] = [];
  for (const [name, markers, want] of [
    ["rules", MARKERS.rules, rulesBlock()],
    ["known", MARKERS.known, knownBlock(known)],
  ] as const) {
    const have = readBlock(bunfig, markers);
    if (have !== want)
      problems.push({
        case: "block",
        message: `bunfig.toml's strict-types ${name} block ${have === undefined ? "is missing" : "differs from what it generates"}: run bun scripts/strict-types.ts --write`,
      });
  }
  return problems;
}

/** Check 6: every listed file exists. */
export function compareExisting(known: Counts, root = ROOT): Problem[] {
  return sortedFiles(known)
    .filter((file) => !existsSync(join(root, file)))
    .map((file) => ({
      case: "missing",
      message: `${file} is in ${KNOWN_PATH} but does not exist: delete its line (bun scripts/strict-types.ts --write)`,
    }));
}

/** The known list on disk. */
export function loadKnown(root = ROOT): Counts {
  return readKnown(JSON.parse(readFileSync(join(root, KNOWN_PATH), "utf8")));
}

/** The declaration budget on disk (an empty one when the file is absent). */
export function loadDeclarations(root = ROOT): Counts {
  const path = join(root, DECLARATIONS_PATH);
  if (!existsSync(path)) return new Map();
  return readKnown(JSON.parse(readFileSync(path, "utf8")));
}

/** The exceptions on disk. */
export function loadExceptions(root = ROOT): Exception[] {
  return readExceptions(
    JSON.parse(readFileSync(join(root, EXCEPTIONS_PATH), "utf8")),
  );
}

/** The known list at a git ref, or undefined when the ref or the file is missing there. */
export function knownAt(ref: string, root = ROOT): Counts | undefined {
  const shown = Bun.spawnSync({
    cmd: ["git", "show", `${ref}:${KNOWN_PATH}`],
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (shown.exitCode !== 0) return undefined;
  return readKnown(JSON.parse(shown.stdout.toString()));
}

/**
 * The known list lowered to a scan's counts: files and counts can only fall.
 * `refused` names every finding the list does not already allow.
 */
export function lowered(
  known: Counts,
  counts: Counts,
): { known: Counts; refused: string[] } {
  const next: Counts = new Map();
  const refused: string[] = [];
  for (const file of sortedFiles(counts)) {
    const listed = known.get(file);
    const found = counts.get(file) ?? {};
    const kept: FileCounts = {};
    for (const kind of KINDS) {
      const have = found[kind] ?? 0;
      if (have === 0) continue;
      const allowed = listed?.[kind] ?? 0;
      if (have > allowed)
        refused.push(`${file}: ${have} ${kind}, ${allowed} allowed`);
      kept[kind] = Math.min(have, allowed);
      if (kept[kind] === 0) delete kept[kind];
    }
    if (KINDS.some((kind) => (kept[kind] ?? 0) > 0)) next.set(file, kept);
  }
  return { known: next, refused };
}

/** Writes known.json and both bunfig blocks. */
export function writeLists(known: Counts, root = ROOT): void {
  writeFileSync(join(root, KNOWN_PATH), formatKnown(known));
  const bunfigPath = join(root, "bunfig.toml");
  writeFileSync(
    bunfigPath,
    withBlocks(readFileSync(bunfigPath, "utf8"), known),
  );
}

/** The counts by package and kind, as a tab-separated table with a total row. */
export function summary(counts: Counts): string {
  const files = new Map<string, number>();
  const byPackage = new Map<string, FileCounts>();
  for (const [file, fileCounts] of counts) {
    const name = file.split("/")[1] ?? file;
    files.set(name, (files.get(name) ?? 0) + 1);
    const row = byPackage.get(name) ?? {};
    for (const kind of KINDS)
      row[kind] = (row[kind] ?? 0) + (fileCounts[kind] ?? 0);
    byPackage.set(name, row);
  }
  const line = (name: string, fileCount: number, row: FileCounts): string => {
    const values = KINDS.map((kind) => row[kind] ?? 0);
    const total = values.reduce((sum, value) => sum + value, 0);
    return [name, fileCount, ...values, total].join("\t");
  };
  const totals: FileCounts = {};
  for (const row of byPackage.values())
    for (const kind of KINDS)
      totals[kind] = (totals[kind] ?? 0) + (row[kind] ?? 0);
  return [
    ["package", "files", ...KINDS, "total"].join("\t"),
    ...[...byPackage.keys()]
      .sort()
      .map((name) =>
        line(name, files.get(name) ?? 0, byPackage.get(name) ?? {}),
      ),
    line("total", counts.size, totals),
  ].join("\n");
}

/** One `any` or `unknown` a declaration file carries outside the allowed places. */
export interface LooseType {
  /** 1-based line. */
  line: number;
  /** Which keyword. */
  kind: "any" | "unknown";
}

/** The reader names, as a regular expression. */
const READER_NAME = /^(?:read|parse|decode|validate|check|coerce)(?:$|[A-Z])/;

/** The name of a declaration, when it has a plain one. */
function declaredName(node: ts.Node): string | undefined {
  if (
    (ts.isFunctionDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isMethodSignature(node) ||
      ts.isPropertySignature(node) ||
      ts.isPropertyDeclaration(node) ||
      ts.isPropertyAssignment(node) ||
      ts.isVariableDeclaration(node) ||
      ts.isParameter(node)) &&
    node.name !== undefined &&
    (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
  )
    return node.name.text;
  return undefined;
}

/** A reader's return type: present, and not void, boolean, undefined, never, any or unknown. */
function readsSomething(type: ts.TypeNode | undefined): boolean {
  if (type === undefined) return false;
  return ![
    ts.SyntaxKind.VoidKeyword,
    ts.SyntaxKind.BooleanKeyword,
    ts.SyntaxKind.UndefinedKeyword,
    ts.SyntaxKind.NeverKeyword,
    ts.SyntaxKind.AnyKeyword,
    ts.SyntaxKind.UnknownKeyword,
  ].includes(type.kind);
}

/** Whether a function-like node is a reader by its name: its own, or that of the binding, property or parameter holding it. */
function isReader(fn: ts.SignatureDeclaration): boolean {
  if (!readsSomething(fn.type)) return false;
  const own =
    ts.isFunctionDeclaration(fn) ||
    ts.isMethodDeclaration(fn) ||
    ts.isMethodSignature(fn)
      ? declaredName(fn)
      : undefined;
  const holder =
    ts.isArrowFunction(fn) ||
    ts.isFunctionExpression(fn) ||
    ts.isFunctionTypeNode(fn)
      ? declaredName(fn.parent)
      : undefined;
  const name = own ?? holder;
  return name !== undefined && READER_NAME.test(name);
}

/** The functions whose parameter can be a guard's input, as the selector's first clause names them. */
function mayGuard(fn: ts.Node): fn is ts.SignatureDeclaration {
  return (
    ts.isFunctionDeclaration(fn) ||
    ts.isFunctionExpression(fn) ||
    ts.isArrowFunction(fn) ||
    ts.isMethodDeclaration(fn) ||
    ts.isMethodSignature(fn) ||
    ts.isFunctionTypeNode(fn) ||
    ts.isConstructorDeclaration(fn) ||
    ts.isGetAccessorDeclaration(fn) ||
    ts.isSetAccessorDeclaration(fn)
  );
}

/** Whether an `unknown` keyword sits in one of the allowed places ({@link UNKNOWN_ALLOWED}). */
export function allowedUnknown(node: ts.Node, jobDefaults: boolean): boolean {
  const parent = node.parent;
  // A plain parameter's annotation: a guard's, a reader's, a rejection callback's.
  if (
    ts.isParameter(parent) &&
    parent.type === node &&
    ts.isIdentifier(parent.name) &&
    parent.initializer === undefined &&
    parent.dotDotDotToken === undefined
  ) {
    const fn = parent.parent;
    if (mayGuard(fn)) {
      if (fn.type !== undefined && ts.isTypePredicateNode(fn.type)) return true;
      if (isReader(fn)) return true;
      const call = fn.parent;
      if (
        (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
        ts.isCallExpression(call) &&
        call.arguments.some((argument) => argument === fn) &&
        ts.isPropertyAccessExpression(call.expression) &&
        ["catch", "then"].includes(call.expression.name.text)
      )
        return true;
    }
  }
  // A caught error.
  if (
    ts.isVariableDeclaration(parent) &&
    parent.type === node &&
    ts.isCatchClause(parent.parent)
  )
    return true;
  // A type parameter's rest-tuple constraint: `unknown[]` or `readonly unknown[]`.
  if (ts.isArrayTypeNode(parent) && parent.elementType === node) {
    const outer =
      ts.isTypeOperatorNode(parent.parent) &&
      parent.parent.operator === ts.SyntaxKind.ReadonlyKeyword
        ? parent.parent
        : parent;
    if (
      ts.isTypeParameterDeclaration(outer.parent) &&
      outer.parent.constraint === outer
    )
      return true;
  }
  // A type argument of a Standard Schema: the side a caller does not read.
  if (
    ts.isTypeReferenceNode(parent) &&
    parent.typeArguments?.some((argument) => argument === node) === true &&
    ts.isIdentifier(parent.typeName) &&
    parent.typeName.text === "StandardSchemaV1"
  )
    return true;
  // An untyped job's default, in @bunnery/jobs and @bunnery/nest.
  if (jobDefaults) {
    for (
      let inner: ts.Node = node, up: ts.Node | undefined = parent;
      up !== undefined && ts.isTypeNode(inner);
      inner = up, up = up.parent
    ) {
      if (
        ts.isTypeParameterDeclaration(up) &&
        up.default === inner &&
        JOB_DEFAULT_NAMES.includes(up.name.text)
      )
        return true;
    }
  }
  // Type-level computation: anywhere inside a conditional type, a mapped type or an `infer`.
  for (let up: ts.Node | undefined = parent; up !== undefined; up = up.parent) {
    if (
      ts.isConditionalTypeNode(up) ||
      ts.isMappedTypeNode(up) ||
      ts.isInferTypeNode(up)
    )
      return true;
  }
  return false;
}

/**
 * Every `any`, and every `unknown` outside the allowed places, in one
 * declaration file: what consumer-check reports as `LOOSE`. It reads the
 * emitted declarations, so it sees what no source lint can, an inferred
 * `any` or `unknown`.
 */
export function looseTypes(
  text: string,
  fileName: string,
  jobDefaults: boolean,
): LooseType[] {
  const source = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const found: LooseType[] = [];
  const visit = (node: ts.Node): void => {
    const kind =
      node.kind === ts.SyntaxKind.AnyKeyword
        ? "any"
        : node.kind === ts.SyntaxKind.UnknownKeyword &&
            !allowedUnknown(node, jobDefaults)
          ? "unknown"
          : undefined;
    if (kind !== undefined)
      found.push({
        line:
          source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        kind,
      });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Every difference between the tree and the lists: checks 1 to 6 (4 against `base` when given). */
export function problems(options: {
  scan: Scan;
  known: Counts;
  exceptions: readonly Exception[];
  bunfig: string;
  base?: Counts;
  root?: string;
}): Problem[] {
  return [
    ...compareBlocks(options.bunfig, options.known),
    ...compareCounts(options.scan, options.known),
    ...(options.base === undefined
      ? []
      : compareGrowth(options.known, options.base)),
    ...compareExceptions(options.scan.suppressed, options.exceptions),
    ...compareExisting(options.known, options.root),
  ];
}

/** The command line. */
async function main(argv: readonly string[]): Promise<number> {
  const unknownFlags = argv.filter(
    (arg) => !["--write", "--seed", "--summary"].includes(arg),
  );
  if (unknownFlags.length > 0) {
    console.error(
      `usage: bun scripts/strict-types.ts [--write | --seed | --summary] (not ${unknownFlags.join(" ")})`,
    );
    return 2;
  }
  const started = performance.now();
  const scan = await scanShipped();
  const counts = countFindings(scan.findings);
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.log(
    `strict-types: ${scan.findings.length} findings in ${counts.size} files, ${scan.suppressed.length} silenced by directives (${seconds}s)`,
  );
  if (argv.includes("--summary")) {
    console.log(summary(counts));
    return 0;
  }
  if (argv.includes("--seed")) {
    writeLists(counts);
    console.log(
      `recorded ${counts.size} files in ${KNOWN_PATH}, and both bunfig.toml blocks`,
    );
    return 0;
  }
  const known = loadKnown();
  if (argv.includes("--write")) {
    const next = lowered(known, counts);
    if (next.refused.length > 0) {
      console.error(
        `refused: ${KNOWN_PATH} only shrinks, and these findings are not in it; fix them first:\n${next.refused.map((line) => `  ${line}`).join("\n")}`,
      );
      return 1;
    }
    writeLists(next.known);
    console.log(
      `${KNOWN_PATH}: ${known.size} -> ${next.known.size} files; bunfig.toml blocks rewritten`,
    );
    return 0;
  }
  const found = problems({
    scan,
    known,
    exceptions: loadExceptions(),
    bunfig: readFileSync(join(ROOT, "bunfig.toml"), "utf8"),
    base: knownAt("origin/develop"),
  });
  for (const problem of found)
    console.error(`[${problem.case}] ${problem.message}`);
  if (found.length === 0)
    console.log("strict-types: the tree matches the lists");
  return found.length === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
