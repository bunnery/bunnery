/**
 * The command line's reader of catalogues against TypeScript's own parser:
 * every file of this package and of @bunnery/ui, and generated catalogues
 * written every way the reader must survive, give the same messages and
 * notes, or the same refusal, from both. The reference is the reader
 * @bunnery/ui used before, on TypeScript's syntax tree.
 *
 * The generated part is seeded: `I18N_SCAN_SEED=<n>` repeats a run, and the
 * seed is printed first.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import ts from "typescript";
import { cataloguesIn } from "../../lib/cli/scan";

/** One reading: the messages as `[key, english, note]`, or the refusal's message. */
type Reading = [string, string, string][] | { refused: string };

/** The JSDoc note TypeScript sees before `node`. */
function noteOf(node: ts.Node, source: ts.SourceFile): string {
  const ranges = ts.getLeadingCommentRanges(source.text, node.pos) ?? [];
  const last = ranges
    .map((range) => source.text.slice(range.pos, range.end))
    .filter((text) => text.startsWith("/**"))
    .at(-1);
  if (last === undefined) return "";
  return last
    .replace(/^\/\*\*|\*\/$/g, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/, "").trim())
    .filter(Boolean)
    .join(" ");
}

/** The reference: every `defineMessages()` call on TypeScript's syntax tree. */
function reference(file: string, text: string): Reading {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const out: [string, string, string][] = [];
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
        out.push([
          `${namespace.text}.${property.name.text}`,
          property.initializer.text,
          noteOf(property, source),
        ]);
      }
    }
    ts.forEachChild(node, visit);
  };
  try {
    visit(source);
  } catch (error) {
    return { refused: (error as Error).message };
  }
  return out;
}

/** The reader under test, in the same shape. */
function ours(file: string, text: string): Reading {
  try {
    return cataloguesIn(file, text).map((m) => [m.key, m.english, m.note]);
  } catch (error) {
    return { refused: (error as Error).message };
  }
}

/** A deterministic generator (mulberry32). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pieces of text a message or a key may hold, the awkward ones above all. */
const PIECES = [
  "Hello",
  " ",
  "{count}",
  "{n, plural, one {# file} other {# files}}",
  "<b>bold</b>",
  "'",
  '"',
  "`",
  "\\",
  "//",
  "/*",
  "*/",
  // A substitution written in a string, which a template would read.
  "$" + "{x}",
  "}",
  "{",
  ":",
  ",",
  "é",
  "\u2014",
  "\n",
  "\t",
  "defineMessages(",
  'defineMessages("fake", {',
];

/** Code around the catalogues, written to trip a reader that is not a lexer. */
const NOISE = [
  `const re = /["'\`]defineMessages\\(/g;`,
  `const tricky = a / b / c;`,
  `const s = "defineMessages('ns', { k: 'v' })";`,
  `// defineMessages("comment", { k: "v" })`,
  `/* defineMessages("block", { k: "v" }) */`,
  `const t = \`\${\`\${"}"}\`} defineMessages("tpl", {}) \`;`,
  `const generic = <T,>(value: T): T => value;`,
  `type Shape = { readonly k: "defineMessages(" };`,
  `function defineMessagesLike(a: string) { return a; }`,
  `const obj = { defineMessages(x: string) { return x; } };`,
  `label: for (;;) { break label; }`,
];

/** Code around the catalogues in a `.tsx` file only: JSX. */
const JSX_NOISE = [
  `function View() { return <p title="it's">Don't {"{"} stop</p>; }`,
  `const node = <div>{"defineMessages(\\"jsx\\", {"} it's </div>;`,
];

/** A string literal for `value` in quote `quote`, with some characters escaped at random. */
function literal(value: string, quote: string, next: () => number): string {
  let out = quote;
  for (const char of value) {
    if (char === quote || char === "\\") out += `\\${char}`;
    else if (char === "\n") out += "\\n";
    else if (char === "\t") out += next() < 0.5 ? "\\t" : "\t";
    else if (quote === "`" && char === "$") out += "\\$";
    else if (char.charCodeAt(0) > 127 && next() < 0.5) {
      out += `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
    } else out += char;
  }
  return out + quote;
}

/** One generated file: catalogues among noise, with notes in every position. */
function generated(next: () => number, index: number, tsx: boolean): string {
  const pick = <T>(list: readonly T[]): T =>
    list[Math.floor(next() * list.length)]!;
  const lines: string[] = [`import { defineMessages } from "@bunnery/i18n";`];
  const calls = 1 + Math.floor(next() * 3);
  for (let c = 0; c < calls; c++) {
    // Each piece of noise in a block of its own, so none is declared twice.
    if (next() < 0.7) lines.push(`{\n${pick(NOISE)}\n}`);
    if (tsx && next() < 0.5) lines.push(`{\n${pick(JSX_NOISE)}\n}`);
    const namespace = `gen${index}.part${c}`;
    const entries: string[] = [];
    const count = Math.floor(next() * 6);
    for (let k = 0; k < count; k++) {
      const name = `key${k}${next() < 0.3 ? "-x" : ""}`;
      const key = name.includes("-")
        ? literal(name, pick(['"', "'"]), next)
        : next() < 0.3
          ? literal(name, pick(['"', "'"]), next)
          : name;
      let value = "";
      const pieces = 1 + Math.floor(next() * 5);
      for (let p = 0; p < pieces; p++) value += pick(PIECES);
      let written = literal(value, pick(['"', "'", "`"]), next);
      const bad = next();
      if (bad < 0.02) written = "name";
      else if (bad < 0.03) written = `${written} as const`;
      let before: string;
      const note = next();
      if (note < 0.3)
        before = `\n  /** Note ${k}: ${pick(PIECES).replace(/\*\//g, "")} */\n  `;
      else if (note < 0.4) before = ` /** same line ${k} */ `;
      else if (note < 0.5)
        before = `\n  /**\n   * Two\n   * lines ${k}.\n   */\n  // then a line comment\n  `;
      else if (note < 0.6) before = `\n  /* plain ${k} */\n  `;
      else before = "\n  ";
      entries.push(
        `${before}${key}${next() < 0.2 ? " " : ""}:${next() < 0.5 ? " " : ""}${written}`,
      );
    }
    const open = next() < 0.2 ? `defineMessages<"t">(` : "defineMessages(";
    const tail = pick(["", ",", ",\n"]);
    const wrap = pick(["", " as const", " satisfies Record<string, string>"]);
    lines.push(
      `export const C${c} = ${open}${literal(namespace, pick(['"', "'"]), next)}, {${entries.join(",")}${entries.length > 0 ? tail : ""}\n}${wrap});`,
    );
  }
  if (next() < 0.5) lines.push(`{\n${pick(NOISE)}\n}`);
  return lines.join("\n");
}

/** The package directory and its neighbour, @bunnery/ui. */
const ROOT = join(import.meta.dir, "..", "..");
const UI = join(ROOT, "..", "ui");

/** Every TypeScript file of this package and @bunnery/ui's app, server, scripts and tests. */
function corpus(): string[] {
  const files: string[] = [];
  for (const [dir, folders] of [
    [ROOT, ["lib", "__tests__"]],
    [UI, ["app", "lib", "scripts", "__tests__"]],
  ] as const) {
    for (const folder of folders) {
      for (const file of new Bun.Glob(`${folder}/**/*.{ts,tsx}`).scanSync(
        dir,
      )) {
        if (!file.includes("node_modules")) files.push(join(dir, file));
      }
    }
  }
  return files;
}

/** Each file whose readings differ, with both readings. */
function differences(
  files: readonly (readonly [string, string])[],
  reader: (file: string, text: string) => Reading,
): string[] {
  const out: string[] = [];
  for (const [file, text] of files) {
    const want = JSON.stringify(reference(file, text));
    const got = JSON.stringify(reader(file, text));
    if (want !== got)
      out.push(`${file}\n  typescript: ${want}\n  ours:       ${got}`);
  }
  return out;
}

const SEED = Number(
  process.env.I18N_SCAN_SEED ?? Math.floor(Math.random() * 2 ** 31),
);
console.log(
  `cli/differential: seed ${SEED} (I18N_SCAN_SEED=${SEED} repeats it)`,
);

describe("the catalogue reader against TypeScript's parser", () => {
  it("reads every file of this package and of @bunnery/ui as TypeScript does", () => {
    const files = corpus().map(
      (file) => [relative(ROOT, file), readFileSync(file, "utf8")] as const,
    );
    expect(files.length).toBeGreaterThan(500);
    const found = files.filter(([, text]) => text.includes("defineMessages("));
    expect(found.length).toBeGreaterThan(20);
    expect(differences(files, ours)).toEqual([]);
  }, 120_000);

  it(`reads 600 generated files as TypeScript does (seed ${SEED})`, () => {
    const next = random(SEED);
    const files = Array.from({ length: 600 }, (_, i) => {
      const tsx = i % 2 === 0;
      return [
        `gen/${i}.${tsx ? "tsx" : "ts"}`,
        generated(next, i, tsx),
      ] as const;
    });
    const readings = files.map(([file, text]) => reference(file, text));
    // The corpus holds notes, refusals and awkward values, or it proves little.
    const messages = readings.flatMap((r) => ("refused" in r ? [] : r));
    expect(messages.length).toBeGreaterThan(1000);
    expect(messages.filter(([, , note]) => note !== "").length).toBeGreaterThan(
      200,
    );
    expect(readings.filter((r) => "refused" in r).length).toBeGreaterThan(5);
    expect(differences(files, ours)).toEqual([]);
  }, 120_000);

  it("catches a reader that differs (negative controls)", () => {
    const next = random(SEED);
    const files = Array.from({ length: 100 }, (_, i) => {
      return [`gen/${i}.ts`, generated(next, i, false)] as const;
    });
    const noNotes = (file: string, text: string): Reading => {
      const read = ours(file, text);
      return "refused" in read ? read : read.map(([k, e]) => [k, e, ""]);
    };
    expect(differences(files, noNotes).length).toBeGreaterThan(0);
    const naive = (file: string, text: string): Reading => {
      const out: [string, string, string][] = [];
      for (const call of text.matchAll(
        /defineMessages\(\s*["']([\w.]+)["'],\s*\{([^}]*)\}/g,
      )) {
        for (const entry of call[2]!.matchAll(/(\w+)\s*:\s*"([^"]*)"/g)) {
          out.push([`${call[1]}.${entry[1]}`, entry[2]!, ""]);
        }
      }
      return out;
    };
    expect(differences(files, naive).length).toBeGreaterThan(50);
  }, 120_000);
});
