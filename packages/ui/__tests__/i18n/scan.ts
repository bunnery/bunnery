/**
 * The language guards' scanners: hard-coded text in the apps' TS and TSX
 * (JSX text with a letter, a string or template literal in an attribute a
 * person sees or hears, and one given to an object property of the same
 * names, `{ text: "Live", title: "…" }`, which a function builds for a
 * component to show), and physical sides in their stylesheets (which mirror
 * wrongly from right to left). Read with TypeScript's parser and plain
 * patterns; no code runs.
 */
import ts from "typescript";

/** One piece of hard-coded text. */
export interface TextFinding {
  /** Its line, 1-based. */
  readonly line: number;
  /** `"text"` for JSX text, else the attribute's name. */
  readonly where: string;
  /** The text, spaces collapsed. */
  readonly text: string;
}

/** Attributes a person sees or hears: a literal there is text to translate. */
const VISIBLE_ATTR =
  /^(?:title|placeholder|alt|label|aria-label|aria-description|aria-valuetext|aria-roledescription|aria-placeholder|summary|description|heading|hint|help|message|caption|tooltip|text|empty|confirm|[a-z]+(?:Label|Text|Title|Message|Hint|Description|Placeholder|Heading|Caption|Summary|Tooltip|Help))$/;

/** A message key: one lower-camel-case word (`statusIdle`), as an object property's value. */
const MESSAGE_KEY = /^[a-z][A-Za-z0-9]*$/;
/** A value shaped like an app path (`confirm: "/confirm"`): an address, not text. */
const APP_PATH = /^(?:\/[\w:.-]*)+$/;

/** Elements whose content is code or a key, not prose: `<code>`, `<kbd>`, `<pre>`, `<samp>`, `<var>`. */
const CODE_ELEMENTS = new Set(["code", "kbd", "pre", "samp", "var"]);

/**
 * Words that read the same in every language the UIs will carry: product
 * and format names and units. Reviewed: add a word only when no translator
 * would change it.
 */
export const ALLOWED_TEXT: ReadonlySet<string> = new Set([
  "bunnery",
  "OpenAPI",
  "AsyncAPI",
  "JSON",
  "CSV",
  "HTTP",
  "URL",
  "ms",
  "KiB",
  "MiB",
]);

/** Whether `text` holds a letter outside the allowed words. */
function readsAsText(text: string): boolean {
  const trimmed = text.replaceAll(/\s+/g, " ").trim();
  if (!/\p{L}/u.test(trimmed)) return false;
  return !trimmed
    .split(/[\s/,.:()·–—-]+/)
    .filter((word) => /\p{L}/u.test(word))
    .every((word) => ALLOWED_TEXT.has(word));
}

/** The literal text of a string or template, `{x}` standing for each substitution; `undefined` for anything else. */
function literalText(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    return (
      node.head.text +
      node.templateSpans.map((span) => `{x}${span.literal.text}`).join("")
    );
  }
  return undefined;
}

/** The tag name of a JSX element, `""` for a fragment. */
function tagOf(node: ts.JsxElement | ts.JsxFragment): string {
  return ts.isJsxElement(node) ? node.openingElement.tagName.getText() : "";
}

/** Every piece of hard-coded text in one TSX or TS source. */
export function hardcodedText(file: string, source: string): TextFinding[] {
  const sf = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const findings: TextFinding[] = [];
  const push = (node: ts.Node, where: string, text: string): void => {
    findings.push({
      line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
      where,
      text: text.replaceAll(/\s+/g, " ").trim(),
    });
  };
  /** The literals inside an attribute's value: a conditional's branches, `??` and `||`'s sides, a template. */
  const literalsIn = (node: ts.Node, found: (literal: ts.Node) => void) => {
    if (literalText(node) !== undefined) {
      found(node);
      return;
    }
    if (ts.isParenthesizedExpression(node)) {
      literalsIn(node.expression, found);
    } else if (ts.isConditionalExpression(node)) {
      literalsIn(node.whenTrue, found);
      literalsIn(node.whenFalse, found);
    } else if (
      ts.isBinaryExpression(node) &&
      [
        ts.SyntaxKind.QuestionQuestionToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.AmpersandAmpersandToken,
      ].includes(node.operatorToken.kind)
    ) {
      literalsIn(node.left, found);
      literalsIn(node.right, found);
    }
  };
  const visit = (node: ts.Node): void => {
    // A catalogue's own English (its strings are the messages), and data
    // serialised for the wire (`JSON.stringify({ message: … })`), which no
    // screen shows as it is.
    if (
      ts.isCallExpression(node) &&
      (node.expression.getText(sf) === "defineMessages" ||
        node.expression.getText(sf) === "JSON.stringify")
    ) {
      return;
    }
    if (
      (ts.isJsxElement(node) || ts.isJsxFragment(node)) &&
      CODE_ELEMENTS.has(tagOf(node))
    ) {
      return;
    }
    if (ts.isJsxText(node)) {
      if (readsAsText(node.text)) push(node, "text", node.text);
      return;
    }
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sf);
      const init = node.initializer;
      if (!VISIBLE_ATTR.test(name) || init === undefined) return;
      const value =
        ts.isJsxExpression(init) && init.expression !== undefined
          ? init.expression
          : init;
      literalsIn(value, (literal) => {
        const text = literalText(literal)!;
        if (readsAsText(text.replaceAll("{x}", " "))) {
          push(literal, name, text);
        }
      });
      return;
    }
    if (
      ts.isPropertyAssignment(node) &&
      (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
      VISIBLE_ATTR.test(node.name.text)
    ) {
      // `{ text: "Live", title: "…" }` built in code for a component to show.
      // A value shaped like a message key (`label: "statusIdle"`) names
      // the catalogue's entry, which `t()` reads later.
      literalsIn(node.initializer, (literal) => {
        const text = literalText(literal)!;
        if (MESSAGE_KEY.test(text) || APP_PATH.test(text)) return;
        if (readsAsText(text.replaceAll("{x}", " "))) {
          push(literal, (node.name as ts.Identifier).text, text);
        }
      });
    }
    if (ts.isJsxExpression(node) && node.expression !== undefined) {
      const parent = node.parent;
      if (ts.isJsxElement(parent) || ts.isJsxFragment(parent)) {
        // `{"Save"}` or `{cond ? "On" : "Off"}` as a child is text too.
        literalsIn(node.expression, (literal) => {
          const text = literalText(literal)!;
          if (readsAsText(text.replaceAll("{x}", " "))) {
            push(literal, "text", text);
          }
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

/** One physical side in a stylesheet. */
export interface CssFinding {
  /** Its line, 1-based. */
  readonly line: number;
  /** The kind of physical rule. */
  readonly kind: string;
  /** The matched text. */
  readonly text: string;
}

/** Physical sides, each with its logical form in the name. */
const PHYSICAL: Readonly<Record<string, RegExp>> = {
  "margin-left/right (margin-inline-start/end)": /\bmargin-(left|right)\s*:/g,
  "padding-left/right (padding-inline-start/end)":
    /\bpadding-(left|right)\s*:/g,
  "border-left/right (border-inline-start/end)":
    /\bborder-(left|right)(-\w+)?\s*:/g,
  "border-*-left/right-radius (border-start-start-radius…)":
    /\bborder-(top|bottom)-(left|right)-radius\s*:/g,
  "left/right (inset-inline-start/end)": /(?:^|[\s;{])(left|right)\s*:/g,
  "text-align: left/right (start/end)": /\btext-align\s*:\s*(left|right)\b/g,
  "float/clear: left/right (a flex layout)":
    /\b(float|clear)\s*:\s*(left|right)\b/g,
  "translateX (a direction-signed value)": /translateX\(/g,
  "background-position left/right": /background-position\s*:[^;]*(left|right)/g,
};

/** Every physical side in one stylesheet, comments ignored (their lines kept). */
export function physicalCss(source: string): CssFinding[] {
  const css = source.replaceAll(/\/\*[\s\S]*?\*\//g, (comment) =>
    comment.replaceAll(/[^\n]/g, " "),
  );
  const findings: CssFinding[] = [];
  for (const [kind, pattern] of Object.entries(PHYSICAL)) {
    for (const match of css.matchAll(pattern)) {
      findings.push({
        line: css.slice(0, match.index).split("\n").length,
        kind,
        text: match[0].trim(),
      });
    }
  }
  return findings.toSorted((a, b) => a.line - b.line);
}
