/**
 * Every management API problem whose `detail` names a value carries it in
 * `params` too (#1294), so a client in another language can word the
 * problem from `code` and `params` instead of showing the English detail.
 *
 * A static walk of `lib/`: each `new ApiProblem(…)`, `notFound(…)`,
 * `conflict(…)` and the sessions' `refuse(…)` whose detail is built with a
 * template literal must pass params (the walk reads `lib/control/`, where
 * the management API makes its problems); a `not_found` problem's params must
 * name its `kind`; and a detail passed on as a bare variable is allowed only
 * inside the wrappers listed here, so a new wrapper cannot slip past. The
 * negative controls plant each kind of miss.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { ApiProblem, conflict, notFound } from "../../lib/control/problems";

/** A substitution as it is written in source: planted code's `${id}`. */
const SUB = "$" + "{id}";

/** The package's root. */
const ROOT = join(import.meta.dir, "..", "..");

/** How each problem-making call takes its detail and its params. */
const MAKERS: Readonly<
  Record<string, { readonly detail: number; readonly params: number }>
> = {
  ApiProblem: { detail: 2, params: 3 },
  notFound: { detail: 0, params: 1 },
  conflict: { detail: 0, params: 2 },
};

/** Makers local to one file: the sessions' `refuse`, a `422` with its params. */
const LOCAL_MAKERS: Readonly<
  Record<
    string,
    Readonly<
      Record<string, { readonly detail: number; readonly params: number }>
    >
  >
> = {
  "lib/control/sessions.ts": { refuse: { detail: 0, params: 1 } },
};

/** The functions that may pass a detail on as a variable: they are the makers' wrappers. */
const WRAPPERS = new Set([
  "lib/control/problems.ts:notFound",
  "lib/control/problems.ts:conflict",
  "lib/control/sessions.ts:refuse",
]);

/** Whether `node` holds a template literal with a substitution. */
function hasTemplate(node: ts.Node): boolean {
  return (
    ts.isTemplateExpression(node) ||
    (ts.forEachChild(node, hasTemplate) ?? false)
  );
}

/** The object literals an argument may be: itself, or each branch of a conditional. */
function objectsOf(node: ts.Expression): ts.ObjectLiteralExpression[] | null {
  if (ts.isObjectLiteralExpression(node)) return [node];
  if (ts.isParenthesizedExpression(node)) return objectsOf(node.expression);
  if (ts.isConditionalExpression(node)) {
    const a = objectsOf(node.whenTrue);
    const b = objectsOf(node.whenFalse);
    return a === null || b === null ? null : [...a, ...b];
  }
  return null;
}

/** The property `name` of an object literal, if it is written there. */
function member(
  object: ts.ObjectLiteralExpression,
  name: string,
): ts.ObjectLiteralElementLike | undefined {
  return object.properties.find(
    (property) =>
      (ts.isPropertyAssignment(property) ||
        ts.isShorthandPropertyAssignment(property)) &&
      ts.isIdentifier(property.name) &&
      property.name.text === name,
  );
}

/** Whether a params argument names `kind`: every object it may be has the member. */
function namesKind(node: ts.Expression): boolean {
  const objects = objectsOf(node);
  return objects !== null && objects.every((o) => member(o, "kind"));
}

/** The name of the function `node` sits in, or `""` at the top level. */
function enclosing(node: ts.Node): string {
  for (let at = node.parent; at !== undefined; at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name) return at.name.text;
    if (
      (ts.isArrowFunction(at) || ts.isFunctionExpression(at)) &&
      ts.isVariableDeclaration(at.parent) &&
      ts.isIdentifier(at.parent.name)
    ) {
      return at.parent.name.text;
    }
  }
  return "";
}

/** Every problem-making call in `source` that breaks the rule, as `file:line why`. */
function findMisses(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const misses: string[] = [];
  const miss = (node: ts.Node, why: string): void => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    misses.push(`${file}:${line + 1} ${why}`);
  };
  const visit = (node: ts.Node): void => {
    let name: string | undefined;
    let args: readonly ts.Expression[] | undefined;
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      name = node.expression.text;
      args = node.arguments;
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      name = node.expression.text;
      args = node.arguments;
    }
    const maker =
      name === undefined
        ? undefined
        : (MAKERS[name] ?? LOCAL_MAKERS[file]?.[name]);
    if (maker !== undefined && args !== undefined && name !== undefined) {
      const detail = args[maker.detail];
      const params = args[maker.params];
      if (detail !== undefined && hasTemplate(detail)) {
        if (params === undefined) {
          miss(node, `${name}: its detail names a value but it has no params`);
        } else if (name === "ApiProblem") {
          const objects = objectsOf(params);
          if (
            objects === null ||
            !objects.every((object) => member(object, "params"))
          ) {
            miss(node, "ApiProblem: its detail names a value but no params");
          }
        }
      }
      if (detail !== undefined && ts.isIdentifier(detail)) {
        const at = `${file}:${enclosing(node)}`;
        if (!WRAPPERS.has(at)) {
          miss(node, `${name}: a detail passed on from ${at}, not a wrapper`);
        }
      }
      if (
        name === "ApiProblem" &&
        args[1] !== undefined &&
        ts.isStringLiteral(args[1]) &&
        args[1].text === "not_found" &&
        detail !== undefined &&
        hasTemplate(detail)
      ) {
        const objects = params === undefined ? null : objectsOf(params);
        const inner = objects?.map((object) => member(object, "params"));
        if (WRAPPERS.has(`${file}:${enclosing(node)}`)) {
          // notFound itself: its own signature asks for the kind.
        } else if (
          inner === undefined ||
          !inner.every(
            (property) =>
              property !== undefined &&
              ts.isPropertyAssignment(property) &&
              namesKind(property.initializer),
          )
        ) {
          miss(node, "not_found: its params do not name a kind");
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return misses;
}

/** The management API's files, relative to the package: where its problems are made. */
function controlFiles(): string[] {
  return [...new Bun.Glob("lib/control/**/*.ts").scanSync(ROOT)].sort();
}

describe("problem params", () => {
  test("every detail that names a value carries it in params", () => {
    const misses: string[] = [];
    for (const file of controlFiles()) {
      const source = readFileSync(join(ROOT, file), "utf8");
      misses.push(...findMisses(relative(ROOT, join(ROOT, file)), source));
    }
    expect(misses).toEqual([]);
  }, 30_000);

  test("negative control: a planted ApiProblem without params is found", () => {
    const misses = findMisses(
      "lib/control/planted.ts",
      `function f(id: string) { throw new ApiProblem(409, "conflict", \`agent "${SUB}" is revoked\`); }`,
    );
    expect(misses).toHaveLength(1);
    expect(misses[0]).toContain("no params");
  });

  test("negative control: extra members without params are found", () => {
    const misses = findMisses(
      "lib/control/planted.ts",
      `function f(id: string) { throw new ApiProblem(409, "conflict", \`"${SUB}" changed\`, { current: 1 }); }`,
    );
    expect(misses).toHaveLength(1);
  });

  test("negative control: a conflict() without params is found", () => {
    const misses = findMisses(
      "lib/control/planted.ts",
      `function f(id: string) { throw conflict(\`group "${SUB}" changed\`, null); }`,
    );
    expect(misses).toHaveLength(1);
  });

  test("negative control: a not_found without a kind is found", () => {
    const misses = findMisses(
      "lib/control/planted.ts",
      `function f(id: string) { throw new ApiProblem(404, "not_found", \`ban "${SUB}" not found\`, { params: { id } }); }`,
    );
    expect(misses).toHaveLength(1);
    expect(misses[0]).toContain("kind");
  });

  test("negative control: a new wrapper passing a detail on is found", () => {
    const misses = findMisses(
      "lib/control/planted.ts",
      'function deny(detail: string) { throw new ApiProblem(403, "forbidden", detail); }',
    );
    expect(misses).toHaveLength(1);
    expect(misses[0]).toContain("not a wrapper");
  });

  test("a literal detail needs no params", () => {
    expect(
      findMisses(
        "lib/control/planted.ts",
        'function f() { throw new ApiProblem(404, "not_found", "the live hub is closed"); }',
      ),
    ).toEqual([]);
  });
});

describe("the problem body", () => {
  test("notFound keeps its detail and carries its params", () => {
    const body = notFound('service "billing"', {
      kind: "service",
      id: "billing",
    }).toBody();
    expect(body).toEqual({
      type: "urn:bun-security:problem:not_found",
      title: "Not Found",
      status: 404,
      code: "not_found",
      detail: 'service "billing" was not found',
      params: { kind: "service", id: "billing" },
    });
  });

  test("conflict carries params beside current, and none when not given", () => {
    const named = conflict('group "edge" changed since revision 3', null, {
      kind: "group",
      id: "edge",
      revision: 3,
    }).toBody();
    expect(named.params).toEqual({ kind: "group", id: "edge", revision: 3 });
    expect(named.current).toBeNull();
    const plain = conflict("the draft changed since you read it", null);
    expect("params" in plain.toBody()).toBe(false);
  });

  test("a problem with no params has no params member", () => {
    const body = new ApiProblem(404, "not_found", "nothing").toBody();
    expect("params" in body).toBe(false);
  });
});
