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
 * The most an app that only digests a body may weigh, minified: it hashes
 * the body on WebCrypto and writes the field (measured: 847 bytes on Bun
 * 1.5.0).
 */
const DIGEST_BOUND = 1024;

/** Text only the signature base has, which digesting does not need. */
const UNRELATED = "@signature-params";

/** The app that digests. */
const DIGEST_APP = `import { contentDigest } from "${MANIFEST.name}";\nexport const digest = (body: string) => contentDigest(body);\n`;

/**
 * The most an app that only adds a digest to a client's requests may weigh,
 * minified: the middleware and the digest (measured: 1,352 bytes on Bun
 * 1.5.0). `@bunnery/client` is only its type.
 */
const CLIENT_BOUND = 2048;

/** Text only the other middleware have: DPoP's header type and the signature base. */
const CLIENT_UNRELATED = ["dpop+jwt", "@signature-params"];

/** The app that adds a digest to a client's requests. */
const CLIENT_APP = `import { withContentDigest } from "${MANIFEST.name}/client";\nexport const middleware = withContentDigest();\n`;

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

/** What is wrong with the digesting app's bundle; empty when nothing is. */
function digestProblems(code: string): string[] {
  const found: string[] = [];
  if (code.length > DIGEST_BOUND) {
    found.push(`${code.length} bytes, over ${DIGEST_BOUND}`);
  }
  if (code.includes(UNRELATED)) found.push(`contains ${UNRELATED}`);
  return found;
}

/** What is wrong with the client app's bundle; empty when nothing is. */
function clientProblems(code: string): string[] {
  const found: string[] = [];
  if (code.length > CLIENT_BOUND) {
    found.push(`${code.length} bytes, over ${CLIENT_BOUND}`);
  }
  for (const text of CLIENT_UNRELATED)
    if (code.includes(text)) found.push(`contains ${text}`);
  return found;
}

describe("a browser bundle", () => {
  it("declares sideEffects: false", () => {
    expect(MANIFEST.sideEffects).toBe(false);
  });

  it("of a digest weighs the digest, not the package", async () => {
    const code = await bundle(WORK, DIGEST_APP);
    expect(digestProblems(code)).toEqual([]);
    expect(code).toContain("SHA-256");
  });

  it("is the same from a copy of the package as published", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), DIGEST_APP);
    expect(digestProblems(code)).toEqual([]);
  });

  it("negative control: with everything imported, the search fails", async () => {
    const code = await bundle(WORK, `export * from "${MANIFEST.name}";\n`);
    expect(digestProblems(code)).toContain(`contains ${UNRELATED}`);
  });

  it("negative control: the bound fails on a bundle over it", () => {
    expect(digestProblems("x".repeat(DIGEST_BOUND + 1))).toEqual([
      `${DIGEST_BOUND + 1} bytes, over ${DIGEST_BOUND}`,
    ]);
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
      return bundle(dir, DIGEST_APP);
    };
    expect(await planted(MANIFEST.sideEffects)).not.toContain("PLANTED");
    expect(await planted(undefined)).toContain("PLANTED");
  });

  it("of one client middleware weighs that middleware, not the others", async () => {
    const code = await bundle(WORK, CLIENT_APP);
    expect(clientProblems(code)).toEqual([]);
    expect(code).toContain("content-digest");
  });

  it("negative control: with the whole client entry imported, the search fails", async () => {
    const code = await bundle(
      WORK,
      `export * from "${MANIFEST.name}/client";\n`,
    );
    expect(clientProblems(code)).toContain("contains dpop+jwt");
  });
});
