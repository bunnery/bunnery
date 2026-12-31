/* eslint-disable no-template-curly-in-string -- the strings quote source text, template literals and their `${…}` included */
import { readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import ts from "typescript";

/**
 * Every 4xx problem whose `detail` names a value also carries that value in
 * `context`, so a client in another language can word the problem from its
 * `code` and `context` without reading the English sentence.
 *
 * Checked on the source, statically, for every `new ApiError(code, status,
 * detail, options)` in `lib/api`, every call of a helper in {@link HELPERS},
 * and every classified answer (`{ status, code, detail, context }`) in
 * `lib/api/errors.ts`. A detail that is a template literal (or a condition
 * between templates, or a local `const` holding one) must have a `context`
 * object literal beside it, and each `${…}` in it must contain the text of
 * one of that context's values: `queue` for `${queue}`,
 * `resolved.retainedFrom` for `${new Date(resolved.retainedFrom).toISOString()}`.
 * A detail written somewhere else is listed in {@link WRITTEN_ELSEWHERE},
 * with why its values are not in context or where they are; a `${…}` that
 * is no value at all is listed in {@link NOT_VALUES}.
 *
 * The live-event socket's rejections (`lib/api/ws/`, a `detail` in a
 * subscribe ack) are not problems and are not checked here.
 */

const lib = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "lib");
const apiDir = join(lib, "api");

/** Helpers that build an ApiError from a detail and a bare context: the argument positions. */
const HELPERS: Readonly<Record<string, { detail: number; context: number }>> = {
  badRange: { detail: 0, context: 1 },
  unavailable: { detail: 0, context: 1 },
};

/**
 * Details written somewhere other than the call, by file and the detail's
 * source text, with the reason each is allowed. A new one fails until it is
 * read and listed here.
 */
const WRITTEN_ELSEWHERE: Readonly<Record<string, string>> = {
  "api/body.ts: refused.message":
    "@bunnery/common's body-reader refusal: names only the request's own Content-Type or Content-Encoding",
  "api/routes/providers.ts: why":
    "the `unavailable` helper's detail: its callers are checked as HELPERS",
  "api/routes/analytics.ts: message":
    "the `badRange` helper's detail: its callers are checked as HELPERS",
  "api/errors.ts: error.message":
    "a library error's message: at the call sites `mapCallSiteError` names, a check's own sentence about the caller's input, whose context is not passed on since it may name internals; in the mapping table, WORKER_STATE_CONFLICT's and DEFAULTS_CHANGED's, whose values are in their context, and SUMMON_MARKER_CONTENDED's, which names none",
  "api/routes/runners.ts: error.message":
    "a ConfigError's sentence about the caller's runner config or schedule (the field's path is in `issues`)",
  "api/sources.ts: error.message":
    "the name rule's sentence, which never repeats the value (`context.kind` names what was refused)",
  'api/routes/jobs.ts: error instanceof ConfigError\n                ? error.message\n                : "cursor is not one this walk issued"':
    "the cursor decoder's sentence; a cursor is opaque, so no value of it is named",
  'api/routes/runners.ts: error instanceof ConfigError\n                ? error.message\n                : "cursor is not one this walk issued"':
    "the cursor decoder's sentence; a cursor is opaque, so no value of it is named",
  "api/routes/workers.ts: issue.message":
    "a VALIDATION issue's own message, repeated in `issues` with its path",
  "api/routes/queues.ts: message":
    "a VALIDATION issue's own message, repeated in `issues` with its path",
  'api/routes/flows.ts: decision.reason ?? "Authentication required"':
    "the app's own authorize() reason, or a fixed sentence",
  'api/routes/flows.ts: decision.reason ?? `Not allowed to add jobs to queue "${queue}"`':
    "the app's own authorize() reason, or the template, whose queue is in context",
  'api/auth.ts: decision.reason ?? "Authentication required"':
    "the app's own authorize() reason, or a fixed sentence",
  'api/auth.ts: decision.reason ?? "Not allowed to perform this action"':
    "the app's own authorize() reason, or a fixed sentence",
};

/** `${…}` expressions that are no value of the request or of what it reads, by file, with why. */
const NOT_VALUES: Readonly<Record<string, string>> = {
  'api/routes/workers.ts: action.instead ? `: ${action.instead}` : ""':
    "a fixed hint the server words for the action (`start it first`), not a value",
  "api/routes/support.ts: operation":
    "the server's English for the route's own operation (`retried`, `cleared of its log`): the caller knows which route it called",
};

/** One problem site found in the source. */
interface Site {
  /** The file, relative to `lib`. */
  readonly file: string;
  /** The 1-based line. */
  readonly line: number;
  /** The problem's code, as written. */
  readonly code: string;
  /** The status, when it is a numeric literal. */
  readonly status: number | undefined;
  /** The detail's kind. */
  readonly detail: "none" | "literal" | "template" | "other";
  /** The detail's source text. */
  readonly detailText: string;
  /** The `${…}` expressions of a template detail, as source text. */
  readonly spans: readonly string[];
  /** The context's values, as source text, or `undefined` when there is no context object literal. */
  readonly context: readonly string[] | undefined;
}

/** The value texts of an object literal's members, a spread's own members included. */
function valuesOf(
  literal: ts.ObjectLiteralExpression,
  source: ts.SourceFile,
): string[] {
  const out: string[] = [];
  for (const property of literal.properties) {
    if (ts.isShorthandPropertyAssignment(property)) {
      out.push(property.name.text);
    } else if (ts.isPropertyAssignment(property)) {
      out.push(property.initializer.getText(source));
    } else if (ts.isSpreadAssignment(property)) {
      // `...(cond ? {} : { executionMode: … })`: the members it may add.
      const visit = (node: ts.Node): void => {
        if (ts.isObjectLiteralExpression(node))
          out.push(...valuesOf(node, source));
        else ts.forEachChild(node, visit);
      };
      visit(property.expression);
    }
  }
  return out;
}

/** The values of `options`' `context` member, or `undefined` without one. */
function contextOf(
  options: ts.Expression | undefined,
  source: ts.SourceFile,
): string[] | undefined {
  if (options === undefined || !ts.isObjectLiteralExpression(options)) {
    return undefined;
  }
  for (const property of options.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      property.name.getText(source) === "context" &&
      ts.isObjectLiteralExpression(property.initializer)
    ) {
      return valuesOf(property.initializer, source);
    }
  }
  return undefined;
}

/** The initializer of a `const` named `name` in a block around `at`, when it is one. */
function localConst(at: ts.Node, name: string): ts.Expression | undefined {
  for (
    let node: ts.Node | undefined = at.parent;
    node !== undefined;
    node = node.parent
  ) {
    if (!ts.isBlock(node) && !ts.isSourceFile(node)) continue;
    for (const statement of node.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === name &&
          declaration.initializer !== undefined
        ) {
          return declaration.initializer;
        }
      }
    }
  }
  return undefined;
}

/** The `${…}` texts of a template, a condition between templates and literals, or `undefined` for anything else. */
function spansOf(
  detail: ts.Expression,
  source: ts.SourceFile,
): string[] | undefined {
  if (ts.isParenthesizedExpression(detail))
    return spansOf(detail.expression, source);
  if (
    ts.isStringLiteral(detail) ||
    ts.isNoSubstitutionTemplateLiteral(detail)
  ) {
    return [];
  }
  if (ts.isTemplateExpression(detail)) {
    return detail.templateSpans.map((span) => span.expression.getText(source));
  }
  if (ts.isConditionalExpression(detail)) {
    const yes = spansOf(detail.whenTrue, source);
    const no = spansOf(detail.whenFalse, source);
    return yes === undefined || no === undefined ? undefined : [...yes, ...no];
  }
  return undefined;
}

/** A detail expression, classified. */
function detailOf(
  detail: ts.Expression | undefined,
  source: ts.SourceFile,
): Pick<Site, "detail" | "detailText" | "spans"> {
  if (detail === undefined)
    return { detail: "none", detailText: "", spans: [] };
  const text = detail.getText(source);
  let spans = spansOf(detail, source);
  if (spans === undefined && ts.isIdentifier(detail)) {
    const held = localConst(detail, detail.text);
    if (held !== undefined) spans = spansOf(held, source);
  }
  if (spans === undefined)
    return { detail: "other", detailText: text, spans: [] };
  return spans.length === 0
    ? { detail: "literal", detailText: text, spans }
    : { detail: "template", detailText: text, spans };
}

/** Every problem site in one file's text, `file` being its path relative to `lib`. */
export function problemSites(file: string, text: string): Site[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const sites: Site[] = [];
  const line = (node: ts.Node): number =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const visit = (node: ts.Node): void => {
    if (
      ts.isNewExpression(node) &&
      node.expression.getText(source) === "ApiError" &&
      node.arguments !== undefined
    ) {
      const [code, status, detail, options] = node.arguments;
      sites.push({
        file,
        line: line(node),
        code: code?.getText(source) ?? "",
        status:
          status !== undefined && ts.isNumericLiteral(status)
            ? Number(status.text)
            : undefined,
        ...detailOf(detail, source),
        context: contextOf(options, source),
      });
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const helper = HELPERS[node.expression.text];
      if (helper !== undefined) {
        const context = node.arguments[helper.context];
        sites.push({
          file,
          line: line(node),
          code: node.expression.text,
          status: undefined,
          ...detailOf(node.arguments[helper.detail], source),
          context:
            context !== undefined && ts.isObjectLiteralExpression(context)
              ? valuesOf(context, source)
              : undefined,
        });
      }
    }
    // A classified answer of the mapping table: `{ status, code, detail, context }`.
    if (
      file === join("api", "errors.ts") &&
      ts.isObjectLiteralExpression(node)
    ) {
      const members = new Map<string, ts.Expression>();
      for (const property of node.properties) {
        if (ts.isPropertyAssignment(property)) {
          members.set(property.name.getText(source), property.initializer);
        }
      }
      const status = members.get("status");
      const code = members.get("code");
      const detail = members.get("detail");
      if (
        status !== undefined &&
        code !== undefined &&
        detail !== undefined &&
        ts.isNumericLiteral(status)
      ) {
        const context = members.get("context");
        sites.push({
          file,
          line: line(node),
          code: code.getText(source),
          status: Number(status.text),
          ...detailOf(detail, source),
          context:
            context !== undefined && ts.isObjectLiteralExpression(context)
              ? valuesOf(context, source)
              : undefined,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return sites;
}

/** What is wrong with one site, or `undefined` when it holds. */
export function problemOf(site: Site): string | undefined {
  // A 5xx's detail never reaches a client: it is always the generic title.
  if (site.status !== undefined && site.status >= 500) return undefined;
  const where = `${site.file}:${site.line} (${site.code})`;
  if (site.detail === "other") {
    const key = `${site.file}: ${site.detailText}`;
    return WRITTEN_ELSEWHERE[key] === undefined
      ? `${where}: its detail \`${site.detailText}\` is written elsewhere; read it and list it in WRITTEN_ELSEWHERE as ${JSON.stringify(key)}`
      : undefined;
  }
  const spans = site.spans.filter(
    (span) => NOT_VALUES[`${site.file}: ${span}`] === undefined,
  );
  if (spans.length === 0) return undefined;
  if (site.context === undefined) {
    return `${where}: its detail names ${spans.map((span) => `\${${span}}`).join(", ")} but it has no context object literal`;
  }
  const values = site.context;
  const missing = spans.filter(
    (span) => !values.some((value) => span.includes(value)),
  );
  return missing.length === 0
    ? undefined
    : `${where}: no context value for ${missing.map((span) => `\${${span}}`).join(", ")}`;
}

/** Every `.ts` file under `dir`. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (entry.name.endsWith(".ts")) out.push(path);
  }
  return out;
}

/** Every site of `lib/api`, parsed once for every test that reads them. */
let scanned: Promise<Site[]> | undefined;

/** Every site of `lib/api`. */
async function allSites(): Promise<Site[]> {
  scanned ??= (async () => {
    const sites: Site[] = [];
    for (const path of sourceFiles(apiDir)) {
      sites.push(
        ...problemSites(relative(lib, path), await Bun.file(path).text()),
      );
    }
    return sites;
  })();
  return await scanned;
}

/**
 * The limit of a test that scans `lib/api`. The scan parses every file there
 * with TypeScript: 0.13 to 0.22 s on an idle machine, and 5.2 to 5.5 s in a
 * seeded shard at a load of 10 to 30 (measured 2026-12-30), past bun:test's
 * 5 s. Its time is CPU, which stretches with the host's load like the round
 * trips `UNDER_LOAD_TIMEOUT` (`../helpers`) was sized for, so it takes the
 * same 30 s, written here: `../helpers` imports the package root, which this
 * file does not otherwise load.
 */
const SCAN_TIMEOUT = 30_000;

describe("4xx problems carry the values their detail names", () => {
  it(
    "every ApiError, helper call and classified answer in lib/api",
    async () => {
      const sites = await allSites();
      const problems = sites.flatMap((site) => problemOf(site) ?? []);
      expect(problems).toEqual([]);
      // The walk found the sites: a refactor that hid them from it would pass vacuously.
      expect(
        sites.filter((site) => site.detail === "template").length,
      ).toBeGreaterThan(40);
    },
    SCAN_TIMEOUT,
  );

  it(
    "every listed exception still exists",
    async () => {
      const sites = await allSites();
      const details = new Set(
        sites.map((site) => `${site.file}: ${site.detailText}`),
      );
      const spans = new Set(
        sites.flatMap((site) =>
          site.spans.map((span) => `${site.file}: ${span}`),
        ),
      );
      expect(
        Object.keys(WRITTEN_ELSEWHERE).filter((key) => !details.has(key)),
      ).toEqual([]);
      expect(Object.keys(NOT_VALUES).filter((key) => !spans.has(key))).toEqual(
        [],
      );
    },
    SCAN_TIMEOUT,
  );

  it("fails a detail whose value is not in context (negative controls)", () => {
    const text = `
      export const a = new ApiError("QUEUE_NOT_FOUND", 404, \`Queue "\${name}" was not found\`);
      export const b = new ApiError("QUEUE_NOT_FOUND", 404, \`Queue "\${name}" was not found\`, { context: { other: id } });
      export const c = new ApiError("QUEUE_NOT_FOUND", 404, \`Queue "\${name}" was not found\`, { context: { queue: name } });
      export const d = new ApiError("INTERNAL", 500, \`Lost \${name}\`);
      export const e = new ApiError("INVALID_ARGUMENT", 400, someMessage);
      export const f = new ApiError("JOB_ACTIVE", 409, ok ? \`Job \${id}\` : \`Run \${run}\`, { context: { id } });
      export function g() { const message = \`At most \${max}\`; throw new ApiError("BULK_LIMIT", 400, message); }
      export const h = badRange(\`Span \${span}\`, { from });
      export const i = new ApiError("CONFIG_NOT_ALLOWED", 409, \`Mode \${String(mode)}\`, { context: { ...(x ? {} : { mode }) } });
    `;
    const found = problemSites(join("api", "fixture.ts"), text).map(problemOf);
    expect(found[0]).toContain("has no context object literal");
    expect(found[1]).toContain("no context value for ${name}");
    expect(found[2]).toBeUndefined();
    expect(found[3]).toBeUndefined();
    expect(found[4]).toContain("is written elsewhere");
    expect(found[5]).toContain("no context value for ${run}");
    expect(found[6]).toContain("names ${max} but it has no context");
    expect(found[7]).toContain("no context value for ${span}");
    expect(found[8]).toBeUndefined();
    expect(found).toHaveLength(9);
  });
});
