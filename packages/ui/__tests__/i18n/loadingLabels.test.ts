/**
 * Every spinner a screen's code shows while it loads (the kit's `onDemand`)
 * is labelled by a message, read at render in the locale shown, never by
 * text written into the call: a written label stays English in every
 * language, and the pseudo-locale checks in Chrome see it only when the
 * spinner happens to be on screen as they read the page.
 */
import { describe, expect, it } from "bun:test";
import { Glob } from "bun";
import ts from "typescript";

const root = new URL("../../app/", import.meta.url).pathname;

/** The `onDemand(load, label)` calls of `source` whose label is written text, as `line: text`. */
function writtenLabels(file: string, source: string): string[] {
  const found: string[] = [];
  const tree = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "onDemand"
    ) {
      const label = node.arguments[1];
      if (
        label !== undefined &&
        (ts.isStringLiteralLike(label) || ts.isTemplateExpression(label))
      ) {
        const { line } = tree.getLineAndCharacterOfPosition(label.getStart());
        found.push(`${file}:${line + 1}: ${label.getText()}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

describe("the loading labels", () => {
  it("are messages in every UI", async () => {
    const found: string[] = [];
    let calls = 0;
    for await (const file of new Glob("**/*.{ts,tsx}").scan(root)) {
      if (file.startsWith("kit/onDemand")) continue;
      const source = await Bun.file(`${root}${file}`).text();
      if (!source.includes("onDemand(") && !source.includes("onDemand<"))
        continue;
      calls += source.split(/onDemand[(<]/).length - 1;
      found.push(...writtenLabels(file, source));
    }
    expect(calls, "onDemand calls were found").toBeGreaterThan(20);
    expect(found).toEqual([]);
  });

  it("negative control: a written label is found", () => {
    const source = `export const S = onDemand(async () => (await import("./s")).S, "Loading the screen");\nexport const T = onDemand<P>(async () => (await import("./t")).T, \`Loading \${what}\`);`;
    expect(writtenLabels("fixture.tsx", source)).toEqual([
      'fixture.tsx:1: "Loading the screen"',
      // The template literal as written in the fixture.
      // eslint-disable-next-line no-template-curly-in-string
      "fixture.tsx:2: `Loading ${what}`",
    ]);
  });

  it("negative control: a message label is not", () => {
    const source = `export const S = onDemand(async () => (await import("./s")).S, loading("screen"));`;
    expect(writtenLabels("fixture.tsx", source)).toEqual([]);
  });
});
