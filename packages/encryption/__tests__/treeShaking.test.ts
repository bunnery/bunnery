/**
 * Tree shaking: an app that imports one export gets that export, not the
 * package, and an app that encrypts stays under its size budget.
 * `package.json` declares `"sideEffects": false`: no module runs anything at
 * load but `server/cli.ts`, and that one only as the main program.
 *
 * Each check bundles a small app with `Bun.build` (browser, minified) and
 * holds its bytes under a bound. Each check has a negative control: the package
 * imported whole, and a copy of it with a side effect planted and
 * `sideEffects` removed, must both fail. Bytes are a correctness check here,
 * not a benchmark.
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

/** The most the one-export app may weigh, minified (measured: 454 bytes). */
const BOUND = 512;

/**
 * The most an app importing only `createEncryptor` may weigh (measured: 7,927
 * bytes on Bun 1.5.0-canary.1, 7,923 on 1.4.2), without what it loads when a
 * first channel is opened or a UI asks for `encryptedFetch()`. It was 7,003
 * before `requirePostQuantum`, whose check and message are 405 of the
 * difference; 147 are what `encryptedFetch()` builds on in the encryptor
 * itself, 102 what loads a channel, and 77 what loads `encryptedFetch()` for
 * a UI. SHA-3 on 32-bit words and the platform's base64 added 193 (7,734
 * before them), written small to stay under it: 9 bytes were left.
 *
 * Raised 2026-12-29 for the strict-types readers (a WebCrypto error told by
 * `instanceof Error` instead of a cast, the key loader kept apart): 7,927 →
 * 7,949 bytes, so 7.75 → 7.8 KiB (the maintainer's decision).
 */
const ENCRYPTOR_BUDGET = 7.8 * 1024;

/** Text from `lib/errors.ts`'s codes, which `EncryptionUnsupportedError` does not need. */
const UNRELATED = "UNKNOWN_KEY";

/**
 * The most an app importing only `createEncryptor` and `encryptedFetch` may
 * weigh (measured: 13,928 bytes; 13,736 before SHA-3 on 32-bit words and the
 * platform's base64). It was 12,116 before eight things: that a body
 * over `maxBytes` is refused (422 bytes), that a key that never loads ends with
 * the caller's signal (196), that a reply without a body is checked (118), that
 * `integrity` is refused (107), that a `Content-Encoding` is (105), that a
 * downloaded file's name is sealed (88), that the page's referrer is kept (60)
 * and that the query is sealed (50). The 102 that
 * load a channel came after, and then `onExchange` (275: 13,461 before it,
 * on Bun 1.5.0-canary.1; 13,457 and 13,732 on 1.4.2), which raised the budget
 * from 13.25 KiB. SHA-3 on 32-bit words and the platform's base64 then added
 * 192 (13,928; 13,924 on 1.4.2) for a 2.7 times faster encrypt, which raised it
 * from 13.5 KiB.
 *
 * Raised 2026-12-29 for the strict-types readers (JSON heads read as objects,
 * the encryptor and the problem's code checked, a `Request` built per kind of
 * input, a WebCrypto error told by `instanceof Error`): 13,928 → 14,168 bytes,
 * so 13.75 → 13.9 KiB (the maintainer's decision).
 */
const FETCH_BUDGET = 13.9 * 1024;

/**
 * The most the part an encrypted channel loads may weigh (measured: 4,067
 * bytes; 4,263 once the opener took its options, the sealed address and the
 * socket factory that `connectJobsLive()` passes). A bundler that cannot
 * split a program puts it in every app that encrypts.
 */
const CHANNEL_BUDGET = 4.5 * 1024;

/** Text only an encrypted channel has. */
const CHANNEL_ONLY = ["/1 channel", "ANSWER_TIMEOUT"];

/** Text only `encryptedFetch()` and the reading of its replies have. */
const FETCH_ONLY = ["is not encrypted, so it was refused", "/1 response"];

/**
 * The most an app importing `createEncryptor` and `encryptRoutes` may weigh,
 * without @bunnery/client (measured: 16,143 bytes; 15,951 before SHA-3 on
 * 32-bit words and the platform's base64). `onExchange` added 297
 * (15,654 before it, on Bun 1.5.0-canary.1; 15,650 and 15,947 on 1.4.2),
 * which raised the budget from 15.5 KiB. SHA-3 on 32-bit words and the
 * platform's base64 then added 192 (16,139 on 1.4.2), which raised it from
 * 15.75 KiB.
 */
const ROUTES_BUDGET = 16 * 1024;

/** Text only `encryptedFetch()` itself has, not the errors it shares with a channel. */
const FETCH_ITSELF = [
  "cannot check integrity",
  "cannot send a Content-Encoding",
];

/** Text only `encryptRoutes()` has. */
const ROUTES_ONLY = "has no route to encrypt";

/** The one-export app. */
const APP = `import { EncryptionUnsupportedError } from "${MANIFEST.name}";\nexport const E = EncryptionUnsupportedError;\n`;

/** The app that encrypts. */
const ENCRYPTOR_APP = `import { createEncryptor } from "${MANIFEST.name}";\nexport const create = createEncryptor;\n`;

/** The app that sends whole requests encrypted. */
const FETCH_APP = `import { createEncryptor, encryptedFetch } from "${MANIFEST.name}";\nexport const secureFetch = (publicKeys: string) => encryptedFetch(createEncryptor({ publicKeys }));\n`;

/** The app whose @bunnery/client encrypts some routes. */
const ROUTES_APP = `import { createEncryptor } from "${MANIFEST.name}";\nimport { encryptRoutes } from "${MANIFEST.name}/client";\nexport const secure = (publicKeys: string) => encryptRoutes(createEncryptor({ publicKeys }), { routes: ["GET /me"] });\n`;

/**
 * Scratch space under the package's `node_modules`, so the package and its
 * dependencies resolve from it. Each app directory gets a `package.json` of
 * its own: without one, the package's own manifest would be the app's
 * package scope, and the import would self-reference the package in place,
 * never the copy.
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
    if (entry === "dts" || entry === "dist") continue;
    if (existsSync(join(ROOT, entry))) {
      cpSync(join(ROOT, entry), join(target, entry), { recursive: true });
    }
  }
  const manifest: Record<string, unknown> = { ...MANIFEST, sideEffects };
  if (sideEffects === undefined) delete manifest.sideEffects;
  writeFileSync(join(target, "package.json"), JSON.stringify(manifest));
  return dir;
}

/**
 * Leaves out what the encryptor loads later: what a first channel needs, and
 * `encryptedFetch()` for a UI that asks for it. An app that imports
 * `encryptedFetch` itself still bundles it: only the dynamic import is left
 * out.
 */
const withoutChannel: Bun.BunPlugin = {
  name: "without-channel",
  setup(build) {
    build.onResolve({ filter: /^\.\/(?:channel|fetch)$/ }, (args) =>
      args.path === "./channel" || args.kind === "dynamic-import"
        ? { path: args.path, external: true }
        : undefined,
    );
  },
};

/**
 * Bundles `code`, written in `dir`, as a browser app's production build would,
 * without what is loaded later.
 */
async function bundle(dir: string, code: string): Promise<string> {
  const entry = join(dir, `app-${apps++}.ts`);
  writeFileSync(entry, code);
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    format: "esm",
    minify: true,
    throw: false,
    plugins: [withoutChannel],
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!result.success) throw new AggregateError(result.logs, "bundle failed");
  return (await Promise.all(result.outputs.map((o) => o.text()))).join("\n");
}

/** What is wrong with the one-export app's bundle; empty when nothing is. */
function problems(code: string): string[] {
  const found: string[] = [];
  if (code.length > BOUND) found.push(`${code.length} bytes, over ${BOUND}`);
  if (code.includes(UNRELATED)) found.push(`contains ${UNRELATED}`);
  return found;
}

describe("a browser bundle", () => {
  it("declares sideEffects: false", () => {
    expect(MANIFEST.sideEffects).toBe(false);
  });

  it("of one export weighs that export, not the package", async () => {
    const code = await bundle(WORK, APP);
    expect(problems(code)).toEqual([]);
    // The export itself is there.
    expect(code).toContain("EncryptionUnsupportedError");
  });

  it("of createEncryptor stays in its budget", async () => {
    const code = await bundle(WORK, ENCRYPTOR_APP);
    expect(code).toContain("HPKE-v1");
    expect(code.length).toBeLessThan(ENCRYPTOR_BUDGET);
    // What encrypts a whole request and reads its reply is not in it.
    for (const text of FETCH_ONLY) expect(code).not.toContain(text);
  });

  it("of encryptedFetch stays in its budget", async () => {
    const code = await bundle(WORK, FETCH_APP);
    for (const text of FETCH_ONLY) expect(code).toContain(text);
    expect(code.length).toBeLessThan(FETCH_BUDGET);
    expect(code).not.toContain(ROUTES_ONLY);
  });

  it("of encryptRoutes stays in its budget", async () => {
    const code = await bundle(WORK, ROUTES_APP);
    expect(code).toContain(ROUTES_ONLY);
    for (const text of FETCH_ONLY) expect(code).toContain(text);
    expect(code.length).toBeLessThan(ROUTES_BUDGET);
  });

  it("loads what a channel needs apart, when a first one is opened", async () => {
    const entry = join(WORK, "channel-app.ts");
    writeFileSync(entry, ENCRYPTOR_APP);
    const { outputs } = await Bun.build({
      entrypoints: [entry],
      target: "browser",
      minify: true,
      splitting: true,
    });
    const texts = await Promise.all(outputs.map((output) => output.text()));
    const lazy = texts.filter((text) => text.includes(CHANNEL_ONLY[0]));
    expect(lazy).toHaveLength(1);
    expect(lazy[0].length).toBeLessThan(CHANNEL_BUDGET);
    for (const text of CHANNEL_ONLY) {
      expect(lazy[0]).toContain(text);
      const others = texts.filter((each) => each !== lazy[0]).join("\n");
      expect(others).not.toContain(text);
    }
    // The app itself asks for it, and does not wait for it.
    const name = outputs[texts.indexOf(lazy[0])].path.split("/").at(-1)!;
    const app = texts.find((text) => text.includes(name));
    expect(app).toContain(`import("./${name}")`);
  });

  it("loads encryptedFetch apart, when a UI asks the encryptor for it", async () => {
    const entry = join(WORK, "ui-fetch-app.ts");
    writeFileSync(entry, ENCRYPTOR_APP);
    const { outputs } = await Bun.build({
      entrypoints: [entry],
      target: "browser",
      minify: true,
      splitting: true,
    });
    const texts = await Promise.all(outputs.map((output) => output.text()));
    const lazy = texts.filter((text) => text.includes(FETCH_ITSELF[0]));
    expect(lazy).toHaveLength(1);
    expect(lazy[0].length).toBeLessThan(FETCH_BUDGET);
    for (const text of FETCH_ITSELF) {
      expect(lazy[0]).toContain(text);
      const others = texts.filter((each) => each !== lazy[0]).join("\n");
      expect(others).not.toContain(text);
    }
    // The app itself asks for it, and does not wait for it.
    const name = outputs[texts.indexOf(lazy[0])].path.split("/").at(-1)!;
    const app = texts.find((text) => text.includes(name));
    expect(app).toContain(`import("./${name}")`);
  });

  it("is the same from a copy of the package as published", async () => {
    const code = await bundle(copyPackage(MANIFEST.sideEffects), APP);
    expect(problems(code)).toEqual([]);
  });

  it("negative control: with everything imported, the budget and the search fail", async () => {
    const code = await bundle(
      WORK,
      `export * from "${MANIFEST.name}";\nexport * from "${MANIFEST.name}/lib/format";\n`,
    );
    expect(problems(code)).toEqual([
      expect.stringMatching(/bytes, over/),
      `contains ${UNRELATED}`,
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
      return bundle(dir, APP);
    };
    expect(await planted(MANIFEST.sideEffects)).not.toContain("PLANTED");
    expect(await planted(undefined)).toContain("PLANTED");
  });
});
