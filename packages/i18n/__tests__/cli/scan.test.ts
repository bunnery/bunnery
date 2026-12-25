/**
 * The command line's reader of catalogues: what it finds in source, the
 * notes, the refusals, and the files an entry reaches.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { cataloguesIn, reachable, scanMessages } from "../../lib/cli/scan";

/** Each found message as `[key, english, note]`. */
function read(text: string, file = "screen.tsx"): [string, string, string][] {
  return cataloguesIn(file, text).map((m) => [m.key, m.english, m.note]);
}

describe("cataloguesIn", () => {
  it("reads keys, English and JSDoc notes, past JSX, regular expressions and templates", () => {
    const text = `import { defineMessages } from "@bunnery/i18n";
// defineMessages("in.a.comment", { no: "never" })
const pattern = /defineMessages\\("in.a.regex", \\{/g;
const quote = "defineMessages('in.a.string', { no: 'x' })";
const nested = \`\${\`\${"}"}\`} defineMessages("in.a.template", {}) \`;
/** The screen's text. */
export const TEXT = defineMessages("shop.cart", {
  /** The count of items in the cart. */
  items: "{count, plural, one {# item} other {# items}}",
  // A line comment is not a note.
  "with-dash": 'It\\'s here \\u2014 ok',
  /**
   * Spread over
   * two lines.
   */
  // and a line comment between
  tpl: \`back\\\`tick\`,
  /* a plain block */ plain: "Plain",
} as const);
export function Cart<T,>(props: { item: T }) {
  return <p title="Don't">Don't {TEXT.items.key} {String(props.item)}</p>;
}`;
    expect(read(text)).toEqual([
      [
        "shop.cart.items",
        "{count, plural, one {# item} other {# items}}",
        "The count of items in the cart.",
      ],
      ["shop.cart.with-dash", "It's here \u2014 ok", ""],
      ["shop.cart.tpl", "back`tick", "Spread over two lines."],
      ["shop.cart.plain", "Plain", ""],
    ]);
  });

  it("takes a note only from a later line than the comma before the key", () => {
    const text = `defineMessages("n", { a: "A", /** not b's */ b: "B",
  /** c's */ c: "C" });`;
    expect(read(text, "a.ts")).toEqual([
      ["n.a", "A", ""],
      ["n.b", "B", ""],
      ["n.c", "C", "c's"],
    ]);
  });

  it("reads several calls in order, with type arguments and satisfies", () => {
    const text = `const A = defineMessages<"x">("a", {
  /** One. */
  one: "One",
} satisfies Record<string, string>);
const B = defineMessages("b", {
  /** Two. */
  two: "Two",
});`;
    expect(read(text, "a.ts")).toEqual([
      ["a.one", "One", "One."],
      ["b.two", "Two", "Two."],
    ]);
  });

  it("leaves a declaration, a method and a property call alone", () => {
    const text = `export function defineMessages(namespace: string, messages: object) { return messages; }
class K { defineMessages(a: string) { return a; } }
i18n.defineMessages(name, other);`;
    expect(read(text, "a.ts")).toEqual([]);
  });

  it("refuses what it cannot read, naming the file", () => {
    const cases: [string, string][] = [
      [
        `defineMessages(name, { a: "A" })`,
        "a.ts: defineMessages() needs a namespace string and an object of messages",
      ],
      [
        'defineMessages(`n`, { a: "A" })',
        "a.ts: defineMessages() needs a namespace string and an object of messages",
      ],
      [
        `defineMessages("n", messages)`,
        'a.ts: defineMessages("n") takes an object literal of messages',
      ],
      [
        `defineMessages("n", { a: name })`,
        'a.ts: every message of defineMessages("n") is a key and a string literal',
      ],
      [
        `defineMessages("n", { a: "A" + "B" })`,
        'a.ts: every message of defineMessages("n") is a key and a string literal',
      ],
      [
        `defineMessages("n", { ...other })`,
        'a.ts: every message of defineMessages("n") is a key and a string literal',
      ],
      [
        'defineMessages("n", { a: `$' + "{x}` })",
        'a.ts: every message of defineMessages("n") is a key and a string literal',
      ],
      [
        `defineMessages("n", { a: ("A") })`,
        'a.ts: every message of defineMessages("n") is a key and a string literal',
      ],
      [
        `defineMessages("n", { a: "A" as const })`,
        'a.ts: every message of defineMessages("n") is a key and a string literal',
      ],
    ];
    for (const [text, message] of cases) {
      expect(() => cataloguesIn("a.ts", text), text).toThrow(message);
    }
  });
});

describe("reachable and scanMessages", () => {
  const dir = mkdtempSync(join(tmpdir(), "bunnery-i18n-scan-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const put = (path: string, text: string): string => {
    const file = join(dir, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
    return file;
  };
  put(
    "package.json",
    JSON.stringify({
      name: "app",
      exports: { "./shared": { default: "./src/shared/index.ts" } },
    }),
  );
  const entry = put(
    "src/main.tsx",
    `import { A } from "./a";
import type { T } from "./types";
import "app/shared";
import "react";
export const lazy = () => import("./lazy");`,
  );
  put("src/a.ts", `export const A = defineMessages("a", { one: "One" });`);
  put(
    "src/types.ts",
    `export const T = defineMessages("t", { never: "Never" });`,
  );
  put(
    "src/lazy.tsx",
    `export const L = defineMessages("l", { late: "Late" });`,
  );
  put(
    "src/shared/index.ts",
    `export * from "./more";\nexport const S = defineMessages("s", { x: "X" });`,
  );
  put(
    "src/shared/more.ts",
    `export const M = defineMessages("m", { y: "Y" });`,
  );
  put("src/unused.ts", `export const U = defineMessages("u", { z: "Z" });`);

  it("follows relative, dynamic and self-referencing imports, not type-only ones or other packages", () => {
    expect(reachable([entry]).map((file) => relative(dir, file))).toEqual([
      "src/a.ts",
      "src/lazy.tsx",
      "src/main.tsx",
      "src/shared/index.ts",
      "src/shared/more.ts",
    ]);
  });

  it("gathers every message by key, sorted, with files relative to the root", () => {
    const found = scanMessages([entry], dir);
    expect([...found.keys()]).toEqual(["a.one", "l.late", "m.y", "s.x"]);
    expect(found.get("l.late")!.file).toBe("src/lazy.tsx");
  });

  it("refuses one key declared in two files", () => {
    const twice = put(
      "src/twice.ts",
      `import "./a";\nexport const B = defineMessages("a", { one: "Again" });`,
    );
    expect(() => scanMessages([twice], dir)).toThrow(
      "a.one is declared in src/a.ts and in src/twice.ts: one namespace per catalogue",
    );
  });
});
