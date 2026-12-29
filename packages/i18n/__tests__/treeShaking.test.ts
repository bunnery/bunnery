/**
 * Tree shaking: an app that imports one export gets that export, not the
 * package. `package.json` declares `"sideEffects": false`: no module runs
 * anything at load.
 *
 * Each check bundles a small app with `Bun.build` (browser, minified) and
 * holds its bytes under a bound, and its text free of what it does not use.
 * Each check has a negative control: the package imported whole must fail
 * the bound and the search, and a copy of the package with a side effect
 * planted must keep it once `sideEffects` is removed. Bytes are a
 * correctness check here, not a benchmark.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";

const ROOT = resolve(import.meta.dir, "..");

/** The package's manifest, as published. */
const MANIFEST = JSON.parse(
  readFileSync(join(ROOT, "package.json"), "utf8"),
) as { name: string; files: string[]; sideEffects?: unknown };

/**
 * The most an app that negotiates a language may weigh, minified: it reads
 * `Accept-Language` and picks among the offered tags (measured: 674 bytes on
 * Bun 1.5.0), with no message parser.
 */
const NEGOTIATE_BOUND = 1024;

/** Text only the writing direction has, which negotiating does not need. */
const UNRELATED = "getTextInfo";

/** Text only the message parser has (its refusal of trailing text). */
const PARSER = "Unexpected text";

/**
 * The most an app that makes an instance may weigh, minified and gzipped.
 * Raised only deliberately, with its reason:
 * - 15,565 bytes, 6,023 gzipped (Bun 1.5.0): the parser, the formatter, the
 *   `Intl` formatters, negotiation and the checks of messages against their
 *   English, with static messages only.
 * - 31,005 bytes, 11,615 gzipped (Bun 1.5.0): source functions, machine
 *   translation (the queue, batching, the limits and circuit, the checks on
 *   what arrives, the hash-keyed cache and store), the English stream,
 *   `ready()`, `refresh()` and `subscribe()`. They live in `createI18n`, so
 *   an app that uses static messages alone carries them too; a test of their
 *   own keeps them from growing unseen.
 * - 34,599 bytes, 12,699 gzipped (Bun 1.5.0; 32,475 and 12,181 before):
 *   2026-12-29: raised for the strict-types readers that replace casts
 *   (maintainer's decision).
 */
const CORE_BUDGET = { bytes: 35 * 1024, gzip: 13 * 1024 };

/** Text only the test helpers have, which an instance does not need. */
const TESTING_ONLY = "conformance";

/** Text only the server middleware has, which an instance does not need. */
const HTTP_ONLY = "cookie must be a non-empty string";

/** Text only the React provider has, which an instance, and a component reading its text, do not need. */
const PROVIDER_ONLY = "I18nProvider: i18n must be an instance";

/** Text only the pseudo-locales have, which an instance does not need. */
const PSEUDO_ONLY = "\u27E6";

/** Text only an instance has (its refusal of a bad `subscribe()` listener), which the pseudo-locales do not need. */
const INSTANCE_ONLY = "a subscribe() listener threw";

/** The most an app that makes pseudo-locales may weigh, minified: the parser and the printer. */
const PSEUDO_BUDGET = 8 * 1024;

/** Text only the translator adapters have, which an instance does not need. */
const ADAPTERS_ONLY = ["DeepL-Auth-Key", "user interface message below"];

/** The app that makes an instance. */
const CORE_APP = `import { createI18n } from "${MANIFEST.name}";\nexport const make = createI18n;\n`;

/** The app that negotiates. */
const NEGOTIATE_APP = `import { canonicalLocale, parseAcceptLanguage } from "${MANIFEST.name}";\nexport const pick = (header: string) => parseAcceptLanguage(header)[0] ?? canonicalLocale("en");\n`;

/**
 * Scratch space under the package's `node_modules`, so the package
 * resolves from it. Each app directory gets a `package.json` of its own:
 * without one, the package's own manifest would be the app's package scope,
 * and the import would self-reference the package in place, never the copy.
 */
const WORK = (() => {
  const base = join(ROOT, "node_modules", ".cache");
  mkdirSync(base, { recursive: true });
  return appDir(mkdtempSync(join(base, "tree-shaking-")));
})();

afterAll(() => rmSync(WORK, { recursive: true, force: true }));

let apps = 0;

/** Makes `dir` an app's package scope; returns it. */
function appDir(dir: string): string {
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "tree-shaking-app", private: true }),
  );
  return dir;
}

/**
 * A copy of the package as it is published (its `files`, without built
 * declarations) in `node_modules` under a fresh directory, with
 * `sideEffects` replaced (`undefined` removes it). Returns the directory: an
 * app written there imports the copy.
 */
function copyPackage(sideEffects: unknown): string {
  const dir = appDir(mkdtempSync(join(WORK, "copy-")));
  const target = join(dir, "node_modules", ...MANIFEST.name.split("/"));
  mkdirSync(target, { recursive: true });
  for (const entry of MANIFEST.files) {
    if (entry === "dts") continue;
    if (existsSync(join(ROOT, entry))) {
      cpSync(join(ROOT, entry), join(target, entry), { recursive: true });
    }
  }
  const manifest: Record<string, unknown> = { ...MANIFEST, sideEffects };
  if (sideEffects === undefined) delete manifest.sideEffects;
  writeFileSync(join(target, "package.json"), JSON.stringify(manifest));
  return dir;
}

/** Bundles `code`, written in `dir`, as a browser app's production build would. */
async function bundle(dir: string, code: string): Promise<string> {
  const entry = join(dir, `app-${apps++}.ts`);
  writeFileSync(entry, code);
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    format: "esm",
    minify: true,
    throw: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!result.success) throw new AggregateError(result.logs, "bundle failed");
  return (await Promise.all(result.outputs.map((o) => o.text()))).join("\n");
}

/** What is wrong with the negotiating app's bundle; empty when nothing is. */
function negotiateProblems(code: string): string[] {
  const found: string[] = [];
  if (code.length > NEGOTIATE_BOUND) {
    found.push(`${code.length} bytes, over ${NEGOTIATE_BOUND}`);
  }
  if (code.includes(UNRELATED)) found.push(`contains ${UNRELATED}`);
  if (code.includes(PARSER)) found.push(`contains ${PARSER}`);
  return found;
}

describe("a browser bundle", () => {
  it("declares sideEffects: false", () => {
    expect(MANIFEST.sideEffects).toBe(false);
  });

  it("of negotiation weighs negotiation, not the package", async () => {
    const code = await bundle(WORK, NEGOTIATE_APP);
    expect(negotiateProblems(code)).toEqual([]);
    expect(code).toContain("getCanonicalLocales");
  });

  it("of an instance stays in its budget, without the pseudo-locales, the test helpers or the server middleware", async () => {
    const code = await bundle(WORK, CORE_APP);
    expect(code).toContain(PARSER);
    expect(code.length).toBeLessThan(CORE_BUDGET.bytes);
    expect(Bun.gzipSync(code).byteLength).toBeLessThan(CORE_BUDGET.gzip);
    expect(code).not.toContain(PSEUDO_ONLY);
    expect(code).not.toContain(TESTING_ONLY);
    expect(code).not.toContain(HTTP_ONLY);
    expect(code).not.toContain(PROVIDER_ONLY);
    for (const marker of ADAPTERS_ONLY) expect(code).not.toContain(marker);
  });

  it("of one translator adapter carries that adapter alone", async () => {
    const code = await bundle(
      WORK,
      `import { deeplTranslator } from "${MANIFEST.name}/deepl";
export const make = deeplTranslator;
`,
    );
    expect(code).toContain(ADAPTERS_ONLY[0]);
    expect(code).not.toContain(ADAPTERS_ONLY[1]);
    expect(code).not.toContain(INSTANCE_ONLY);
  });

  it("negative control: both adapters imported are found", async () => {
    const code = await bundle(
      WORK,
      `${CORE_APP}export { deeplTranslator } from "${MANIFEST.name}/deepl";\nexport { llmTranslator } from "${MANIFEST.name}/llm";\n`,
    );
    for (const marker of ADAPTERS_ONLY) expect(code).toContain(marker);
  });

  it("of a component reading its text carries the hooks, not the provider", async () => {
    const code = await bundle(
      WORK,
      `import { useText } from "${MANIFEST.name}/react";
export const read = useText;
`,
    );
    expect(code).toContain("bdi");
    expect(code).not.toContain(PROVIDER_ONLY);
    expect(code).not.toContain(HTTP_ONLY);
  });

  it("of the pseudo-locales carries the parser, not an instance", async () => {
    const code = await bundle(
      WORK,
      `import { pseudoMessages } from "${MANIFEST.name}/pseudo";
export const make = pseudoMessages;
`,
    );
    expect(code).toContain(PSEUDO_ONLY);
    expect(code).toContain(PARSER);
    expect(code).not.toContain(INSTANCE_ONLY);
    expect(code.length).toBeLessThan(PSEUDO_BUDGET);
  });

  it("negative control: an instance imported beside the pseudo-locales is found", async () => {
    const code = await bundle(
      WORK,
      `${CORE_APP}export { pseudoMessages } from "${MANIFEST.name}/pseudo";\n`,
    );
    expect(code).toContain(INSTANCE_ONLY);
  });

  it("is the same from a copy of the package as published", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), NEGOTIATE_APP);
    expect(negotiateProblems(code)).toEqual([]);
  });

  it("negative control: with everything imported, the bound and the searches fail", async () => {
    const code = await bundle(WORK, `export * from "${MANIFEST.name}";\n`);
    expect(negotiateProblems(code)).toEqual([
      expect.stringMatching(/bytes, over/),
      `contains ${UNRELATED}`,
      `contains ${PARSER}`,
    ]);
  });

  it("negative control: the pseudo-locales imported are found", async () => {
    const code = await bundle(
      WORK,
      `${CORE_APP}export { pseudoMessage } from "${MANIFEST.name}/lib/core/pseudo";\n`,
    );
    expect(code).toContain(PSEUDO_ONLY);
  });

  it("negative control: the provider imported is found", async () => {
    const code = await bundle(
      WORK,
      `import { I18nProvider } from "${MANIFEST.name}/react";
export const provide = I18nProvider;
`,
    );
    expect(code).toContain(PROVIDER_ONLY);
  });

  it("negative control: the server middleware imported is found", async () => {
    const code = await bundle(
      WORK,
      `${CORE_APP}export { i18nMiddleware } from "${MANIFEST.name}/http";\n`,
    );
    expect(code).toContain(HTTP_ONLY);
  });

  it("negative control: a side effect is dropped only while the field says there is none", async () => {
    const planted = async (sideEffects: unknown): Promise<string> => {
      const dir = copyPackage(sideEffects);
      const entry = join(dir, "node_modules", MANIFEST.name, "lib/index.ts");
      writeFileSync(
        join(entry, "../planted.ts"),
        "(globalThis as { PLANTED?: boolean }).PLANTED = true;\n",
      );
      const text = readFileSync(entry, "utf8");
      writeFileSync(entry, `${text}\nexport * from "./planted";\n`);
      return bundle(dir, NEGOTIATE_APP);
    };
    expect(await planted(MANIFEST.sideEffects)).not.toContain("PLANTED");
    expect(await planted(undefined)).toContain("PLANTED");
  });
});
