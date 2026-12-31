/**
 * `./client` is the package's one browser entry (plan §11), and the optional
 * peers stay behind the entries that need them. Two checks:
 *
 * - **entry isolation:** every literal `exports` key is walked through its
 *   static run-time import graph in `lib/` (`Bun.Transpiler.scanImports`, so
 *   type-only imports, which never load, are not followed), and the packages
 *   it reaches are held against {@link ALLOWED}. `./client` may reach
 *   `@bunnery/client` and nothing else: no `node:*`, no `bun`, no
 *   better-auth, no @bunnery/common. A negative control plants a `node:` import
 *   and a better-auth import in the walk.
 * - **the browser bundle:** `Bun.build({ target: "browser" })` of the entry,
 *   unminified so identifiers survive, with @bunnery/client inlined, holds nothing
 *   only server code contains. A negative control builds an entry that also
 *   imports the session module, and the check must catch it.
 *
 * The consumer check (`browser` column) proves the declarations need no
 * Node or Bun types, against the packed tarball.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";

const ROOT = resolve(import.meta.dir, "../..");

/** The packages each entry may load at run time (bare specifiers, by package). */
const ROOT_ENTRY = [
  "@bunnery/common",
  "@bunnery/contract",
  "better-auth",
  "node:module",
];
const SERVE = ["@bunnery/common", "better-auth", "node:module"];
const SQL = [
  "@bunnery/common",
  "@bunnery/sql",
  "better-auth",
  "bun",
  "node:async_hooks",
];
const PASSWORD = ["@better-auth/core", "better-auth", "bun"];
const CLIENT = ["@bunnery/client"];
/**
 * `./security` requires @bunnery/security and @bunnery/cache by name when its functions
 * are called (`lib/security/load.ts`, through `node:module`), never at load.
 */
const SECURITY = [
  "@bunnery/common",
  "@bunnery/contract",
  "better-auth",
  "node:module",
];
/** `./ui` describes an instance it is handed: nothing of better-auth at run time. */
const UI = ["@bunnery/common"];
/** `./fields` builds better-auth's field validators and a plugin with its hook. */
const FIELDS = ["@better-auth/core", "@bunnery/common", "better-auth"];
/** `./authorize*` import @bunnery/jobs and @bunnery/security as types only: nothing of them at run time. */
const AUTHORIZE = ["@bunnery/common"];

/** Every literal `exports` key and what it may reach. */
const ALLOWED: Record<string, readonly string[]> = {
  ".": ROOT_ENTRY,
  "./lib": ROOT_ENTRY,
  "./serve": SERVE,
  "./lib/serve": SERVE,
  "./sql": SQL,
  "./lib/sql": SQL,
  "./password": PASSWORD,
  "./lib/password": PASSWORD,
  "./authorize": AUTHORIZE,
  "./lib/authorize": AUTHORIZE,
  "./authorize/jobs": AUTHORIZE,
  "./lib/authorize/jobs": AUTHORIZE,
  "./authorize/security": AUTHORIZE,
  "./lib/authorize/security": AUTHORIZE,
  "./authorize/ui": AUTHORIZE,
  "./lib/authorize/ui": AUTHORIZE,
  "./security": SECURITY,
  "./lib/security": SECURITY,
  "./client": CLIENT,
  "./lib/client": CLIENT,
  "./ui": UI,
  "./lib/ui": UI,
  "./fields": FIELDS,
  "./lib/fields": FIELDS,
};

/** The browser entries. */
const BROWSER = new Set(["./client", "./lib/client"]);

const manifest = JSON.parse(
  readFileSync(join(ROOT, "package.json"), "utf8"),
) as {
  exports: Record<string, string | { default: string }>;
};

/** Every literal (pattern-free) `exports` key with its run-time target. */
const ENTRIES = Object.entries(manifest.exports).flatMap(([key, value]) =>
  typeof value === "object" && !key.includes("*")
    ? [[key, join(ROOT, value.default)] as const]
    : [],
);

const transpiler = new Bun.Transpiler({ loader: "ts" });

/** Resolves a relative specifier as Bun would for a `.ts` source tree. */
function resolveRelative(from: string, specifier: string): string {
  const base = resolve(dirname(from), specifier);
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base.replace(/\.js$/, "")}.ts`,
    join(base, "index.ts"),
  ]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  throw new Error(
    `${relative(ROOT, from)}: cannot resolve ${JSON.stringify(specifier)}`,
  );
}

/** The package a bare specifier names (`@scope/name`, `name`), or the built-in itself. */
function packageOf(specifier: string): string {
  if (specifier.startsWith("node:") || specifier.startsWith("bun:"))
    return specifier;
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

/** What an entry loads at run time: every bare specifier its graph reaches, by package. */
function reach(
  entry: string,
  read: (path: string) => string = (path) => readFileSync(path, "utf8"),
): Set<string> {
  const found = new Set<string>();
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const { path } of transpiler.scanImports(read(file))) {
      if (path.startsWith(".")) queue.push(resolveRelative(file, path));
      else found.add(packageOf(path));
    }
  }
  return found;
}

/** The problems with one entry's reach. */
function problems(key: string, reached: Set<string>): string[] {
  const allowed = new Set(ALLOWED[key] ?? []);
  const out: string[] = [];
  for (const name of [...reached].sort()) {
    if (!allowed.has(name)) out.push(`exports["${key}"] loads ${name}`);
    if (
      BROWSER.has(key) &&
      (name.startsWith("node:") || name === "bun" || name.startsWith("bun:"))
    ) {
      out.push(`exports["${key}"] (browser) loads ${name}`);
    }
  }
  return out;
}

describe("entry isolation", () => {
  it("has a row for every literal exports key", () => {
    expect(ENTRIES.map(([key]) => key).sort()).toEqual(
      Object.keys(ALLOWED).sort(),
    );
  });

  for (const [key, file] of ENTRIES) {
    it(`${key} loads only what it may`, () => {
      expect(problems(key, reach(file))).toEqual([]);
    });
  }

  it("./client reaches bun-client, so the walk follows its imports", () => {
    const client = ENTRIES.find(([key]) => key === "./client")![1];
    expect([...reach(client)]).toEqual(["@bunnery/client"]);
  });

  it("negative control: a planted node: or better-auth import in ./client is caught", () => {
    const client = ENTRIES.find(([key]) => key === "./client")![1];
    const module = join(ROOT, "lib/client/client.ts");
    for (const planted of [
      'import { x } from "node:fs";',
      'import { y } from "better-auth";',
    ]) {
      const read = (path: string) =>
        path === module
          ? `${planted}\n${readFileSync(path, "utf8")}`
          : readFileSync(path, "utf8");
      expect(problems("./client", reach(client, read)).length).toBeGreaterThan(
        0,
      );
    }
  });
});

/** Text only server code contains. */
const SERVER_MARKERS: readonly RegExp[] = [
  /["'`](?:node|bun):[\w/]+["'`]/,
  /\bimport\.meta\.require\b/,
  /\bBun\.\w+/,
  /\brequire\(/,
  /@bunnery\/common/,
  // A better-auth module by name (its own messages may say "better-auth").
  /["'`](?:@better-auth\/[\w-]+|better-auth|better-call)(?:\/[\w/-]+)?["'`]/,
  /\bbetterAuth\b/,
  /x-bun-auth-client-ip/,
  /urn:bun-auth:error/,
];

/** The server markers found in `code`, as their sources. */
function serverMarkersIn(code: string): string[] {
  return SERVER_MARKERS.filter((marker) => marker.test(code)).map(
    (marker) => marker.source,
  );
}

/** Scratch space for the negative control's entry, under `node_modules` as the tree-shaking test's. */
const WORK = (() => {
  const base = join(ROOT, "node_modules", ".cache");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, "client-entry-"));
})();
afterAll(() => rmSync(WORK, { recursive: true, force: true }));

/** Builds `entry` for a browser, unminified, with every package inlined. */
async function build(entry: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    format: "esm",
    minify: false,
    throw: false,
  });
  if (!result.success) throw new AggregateError(result.logs, "bundle failed");
  return (
    await Promise.all(result.outputs.map((output) => output.text()))
  ).join("\n");
}

describe("the browser bundle of ./client", () => {
  it("builds with bun-client inlined and holds nothing of a server", async () => {
    const code = await build(join(ROOT, "lib/client/index.ts"));
    expect(code).toContain("createAuthClient");
    // @bunnery/client's createClient is in it, inlined.
    expect(code).toContain("UnexpectedStatusError");
    expect(serverMarkersIn(code)).toEqual([]);
  });

  it("negative control: an entry that also imports the session module is caught", async () => {
    const entry = join(WORK, "leaky.ts");
    writeFileSync(
      entry,
      `export { createAuthClient } from ${JSON.stringify(join(ROOT, "lib/client/index.ts"))};\n` +
        `export { requireSession } from ${JSON.stringify(join(ROOT, "lib/session.ts"))};\n`,
    );
    const code = await build(entry);
    expect(serverMarkersIn(code).length).toBeGreaterThan(0);
  });
});
