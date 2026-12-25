/**
 * The `bunnery-i18n` command, each subcommand run in a scratch app: what it
 * writes, what it prints, and its exit status.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../../lib/cli/main";

const ROOT = join(import.meta.dir, "..", "..");
/** The scratch app of the running test: a fresh one each time, so the tests hold in any order. */
let APP = "";

/** Writes a file of the scratch app. */
function put(path: string, text: string): void {
  const file = join(APP, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
}

/** Reads a JSON file of the scratch app. */
function json(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(APP, path), "utf8")) as Record<
    string,
    unknown
  >;
}

/** Runs the command in the scratch app, collecting what it prints. */
async function cli(
  ...argv: string[]
): Promise<{ status: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const status = await run(argv, {
    cwd: APP,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { status, out, err };
}

beforeEach(() => {
  APP = mkdtempSync(join(tmpdir(), "bunnery-i18n-cli-"));
  put(
    "src/main.tsx",
    `import { defineMessages } from "@bunnery/i18n";
  import "./cart";
  /** The shop's header. */
  export const HEADER = defineMessages("shop", {
    /** The page's title. */
    title: "Shop",
  });
  export const App = () => <h1>{HEADER.title.key}</h1>;`,
  );
  put(
    "src/cart.ts",
    `export const CART = defineMessages("shop.cart", {
    /** How many items the cart holds. */
    items: "{count, plural, one {# item} other {# items}}",
    hello: "Hello, <b>{name}</b>",
  });`,
  );
});
afterEach(() => rmSync(APP, { recursive: true, force: true }));

describe("bunnery-i18n", () => {
  it("extract writes the English and its notes", async () => {
    const { status, out } = await cli("extract", "src/main.tsx");
    expect(status).toBe(0);
    expect(out).toEqual([`3 messages written to ${join(APP, "locales")}`]);
    expect(json("locales/en.json")).toEqual({
      "shop.cart.hello": "Hello, <b>{name}</b>",
      "shop.cart.items": "{count, plural, one {# item} other {# items}}",
      "shop.title": "Shop",
    });
    expect(json("locales/en.notes.json")).toEqual({
      "shop.cart.hello": "",
      "shop.cart.items": "How many items the cart holds.",
      "shop.title": "The page's title.",
    });
  });

  it("extract --format ndjson writes one entry a line", async () => {
    const { status } = await cli(
      "extract",
      "src/main.tsx",
      "--out",
      "nd",
      "--format=ndjson",
    );
    expect(status).toBe(0);
    const lines = readFileSync(join(APP, "nd/en.ndjson"), "utf8")
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as unknown);
    expect(lines).toEqual([
      { key: "shop.cart.hello", message: "Hello, <b>{name}</b>" },
      {
        key: "shop.cart.items",
        message: "{count, plural, one {# item} other {# items}}",
        note: "How many items the cart holds.",
      },
      { key: "shop.title", message: "Shop", note: "The page's title." },
    ]);
  });

  it("types writes the keys' union and the text type", async () => {
    const { status } = await cli(
      "types",
      "src/main.tsx",
      "--out",
      "src/messages.gen.ts",
    );
    expect(status).toBe(0);
    const text = readFileSync(join(APP, "src/messages.gen.ts"), "utf8");
    expect(text).toContain(
      'export type MessageKey =\n  | "shop.cart.hello"\n  | "shop.cart.items"\n  | "shop.title";',
    );
    expect(text).toContain(
      "export type MessageText = { readonly [K in MessageKey]: string };",
    );
  });

  it("check passes whole translations and names each problem of the others", async () => {
    await cli("extract", "src/main.tsx");
    put(
      "locales/fr.json",
      JSON.stringify({
        "shop.cart.hello": "Bonjour, <b>{name}</b>",
        "shop.cart.items":
          "{count, plural, one {# article} many {# d'articles} other {# articles}}",
        "shop.title": "Boutique",
      }),
    );
    expect(await cli("check", "src/main.tsx")).toEqual({
      status: 0,
      out: ["1 locale(s), 3 messages: no problem"],
      err: [],
    });
    put(
      "locales/de.json",
      JSON.stringify({
        "shop.cart.hello": "Hallo, <i>{nom}</i>",
        "shop.cart.items": "{count, plural, other {# Artikel}}",
        "shop.gone": "Weg",
      }),
    );
    const { status, err } = await cli("check");
    expect(status).toBe(1);
    expect(err).toEqual([
      "de shop.gone: there is no English message with this key",
      "de shop.cart.hello: {nom} is not an argument of the English",
      "de shop.cart.hello: {name} of the English is missing",
      "de shop.cart.hello: <i> is not a tag of the English",
      "de shop.cart.hello: <b> of the English is missing",
      "de shop.cart.items: {count} has no one branch, which de uses",
      "de shop.title: missing or empty",
    ]);
  });

  it("check names a stale en.json", async () => {
    await cli("extract", "src/main.tsx");
    put(
      "locales/fr.json",
      JSON.stringify({
        "shop.cart.hello": "Bonjour, <b>{name}</b>",
        "shop.cart.items":
          "{count, plural, one {# article} many {# d'articles} other {# articles}}",
        "shop.title": "Boutique",
      }),
    );
    put(
      "src/cart.ts",
      `export const CART = defineMessages("shop.cart", {
  /** How many items the cart holds. */
  items: "{count, plural, one {# item} other {# items}}",
  hello: "Hello, <b>{name}</b>",
  bye: "Bye",
});`,
    );
    const { status, err } = await cli("check", "src/main.tsx");
    expect(status).toBe(1);
    expect(err).toEqual([
      `${join(APP, "locales", "en.json")} is stale: run extract`,
      "fr shop.cart.bye: missing or empty",
    ]);
    expect((await cli("extract", "src/main.tsx")).status).toBe(0);
    expect((await cli("check", "src/main.tsx")).err).toEqual([
      "fr shop.cart.bye: missing or empty",
    ]);
  });

  it("pseudo writes a pseudo-locale from en.json, which passes the checks", async () => {
    await cli("extract", "src/main.tsx");
    const { status } = await cli("pseudo", "--locale", "en-XA");
    expect(status).toBe(0);
    const messages = json("locales/en-XA.json");
    expect(Object.keys(messages)).toHaveLength(3);
    expect(messages["shop.title"]).toBe("⟦Šĥöƥ ··⟧");
    expect(await cli("check")).toEqual({
      status: 0,
      out: ["1 locale(s), 3 messages: no problem"],
      err: [],
    });
  });

  it("pseudo writes ar-XB with every Arabic plural category, which passes the checks", async () => {
    await cli("extract", "src/main.tsx");
    expect((await cli("pseudo", "--locale", "ar-XB")).status).toBe(0);
    const items = json("locales/ar-XB.json")["shop.cart.items"] as string;
    for (const category of ["zero", "one", "two", "few", "many", "other"]) {
      expect(items).toContain(` ${category} {`);
    }
    expect(await cli("check")).toEqual({
      status: 0,
      out: ["1 locale(s), 3 messages: no problem"],
      err: [],
    });
  });

  it("translate fills what a locale lacks with the config's translator, keeping what it has", async () => {
    await cli("extract", "src/main.tsx");
    put(
      "i18n.config.ts",
      `import { fakeTranslator } from ${JSON.stringify(join(ROOT, "lib/testing/index.ts"))};
export default { translate: fakeTranslator() };`,
    );
    put("locales/ja.json", JSON.stringify({ "shop.title": "ショップ" }));
    const { status, out } = await cli(
      "translate",
      "--to",
      "ja",
      "--config",
      "i18n.config.ts",
    );
    expect(status).toBe(0);
    expect(out).toEqual([
      `2 of 2 missing messages translated into ${join(APP, "locales", "ja.json")}; review them before committing`,
    ]);
    expect(json("locales/ja.json")).toEqual({
      "shop.cart.hello": "ja: Hello, <b>{name}</b>",
      "shop.cart.items": "ja: {count, plural, one {# item} other {# items}}",
      "shop.title": "ショップ",
    });
    const records = json("locales/ja.machine.json");
    expect(Object.keys(records)).toEqual([
      "shop.cart.hello",
      "shop.cart.items",
    ]);
    expect(records["shop.cart.hello"]).toEqual({
      value: "ja: Hello, <b>{name}</b>",
      translator: "fake",
      at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    });
    const share = (text: string): string =>
      `ja: ${text} of 3 messages are machine translations no one has changed (${join(APP, "locales", "ja.machine.json")})`;
    expect((await cli("check")).out).toEqual([
      share("2"),
      "1 locale(s), 3 messages: no problem",
    ]);
    // A person's edit makes it theirs.
    put(
      "locales/ja.json",
      JSON.stringify({
        ...json("locales/ja.json"),
        "shop.cart.hello": "こんにちは、<b>{name}</b>",
      }),
    );
    expect((await cli("check")).out).toEqual([
      share("1"),
      "1 locale(s), 3 messages: no problem",
    ]);
  });

  it("translate keeps out a translation that fails the checks, and says so", async () => {
    await cli("extract", "src/main.tsx");
    put(
      "bad.config.ts",
      `import { fakeTranslator } from ${JSON.stringify(join(ROOT, "lib/testing/index.ts"))};
export default { translate: fakeTranslator((r) => r.message === "shop.cart.hello" ? "Hola {nombre}" : r.lang + ": " + r.enValue) };`,
    );
    const { status, out } = await cli(
      "translate",
      "--to",
      "pt",
      "--config",
      "bad.config.ts",
    );
    expect(status).toBe(1);
    expect(out[0]).toStartWith("2 of 3 missing messages translated into");
    expect(json("locales/pt.json")["shop.cart.hello"]).toBeUndefined();
  });

  it("refuses a wrong call with status 2 and the usage", async () => {
    const cases: [string[], string][] = [
      [["extract"], "bunnery-i18n: extract needs an entry"],
      [
        ["extract", "x.ts", "--locale", "fr"],
        "bunnery-i18n: extract takes no --locale",
      ],
      [["extract", "x.ts", "--out"], "bunnery-i18n: --out needs a value"],
      [["types", "src/main.tsx"], "bunnery-i18n: types needs --out"],
      [
        ["pseudo", "--locale", "fr"],
        "bunnery-i18n: --locale is en-XA or ar-XB",
      ],
      [
        ["translate", "--to", "en-GB", "--config", "x"],
        "bunnery-i18n: --to needs a language tag other than English",
      ],
      [["translate", "--to", "fr"], "bunnery-i18n: translate needs --config"],
      [["nope"], "bunnery-i18n: unknown command nope"],
    ];
    for (const [argv, first] of cases) {
      const { status, err } = await cli(...argv);
      expect(status, argv.join(" ")).toBe(2);
      expect(err[0], argv.join(" ")).toBe(first);
      expect(err[1], argv.join(" ")).toStartWith("usage: bunnery-i18n");
    }
  });

  it("answers status 1 for an unreadable catalogue, naming the file", async () => {
    put("src/broken.ts", `defineMessages("b", { a: name });`);
    const { status, err } = await cli("extract", "src/broken.ts");
    expect(status).toBe(1);
    expect(err).toEqual([
      'bunnery-i18n: src/broken.ts: every message of defineMessages("b") is a key and a string literal',
    ]);
  });

  it("runs as the package's bin", () => {
    const manifest = JSON.parse(
      readFileSync(join(ROOT, "package.json"), "utf8"),
    ) as { bin: Record<string, string> };
    const bin = join(ROOT, manifest.bin["bunnery-i18n"]!);
    expect(existsSync(bin)).toBe(true);
    const result = Bun.spawnSync(["bun", bin, "help"], { cwd: APP });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toStartWith("usage: bunnery-i18n");
    expect(readFileSync(bin, "utf8")).toStartWith("#!/usr/bin/env bun\n");
  });
});
