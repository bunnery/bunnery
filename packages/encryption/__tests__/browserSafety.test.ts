/**
 * The package's main entry is browser-safe: it bundles for a browser with no
 * Bun or Node API in it, and its module graph has nothing from `server/`,
 * where the private keys are, or from `http/`, and no other package. Unminified, so
 * identifiers survive for the search; the negative control proves the search
 * catches the two server entries.
 */
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "bun:test";

const ROOT = resolve(import.meta.dir, "..");
const LIB = join(ROOT, "lib");

/** Text only server code contains (the other packages' markers). */
const SERVER_MARKERS: readonly RegExp[] = [
  /["'`](?:node|bun):[\w/]+["'`]/,
  /\bimport\.meta\.(?:require|dir|path)\b/,
  /\bBun\.\w+/,
  /\bprocess\.(?:env|platform|versions|cwd|nextTick)\b/,
  /\brequire\(/,
  /\bBuffer\.(?:from|alloc|concat|isBuffer)\b/,
  /@bunnery\/common/,
];

/** The server markers found in `code`, as their sources. */
function serverMarkersIn(code: string): string[] {
  return SERVER_MARKERS.filter((marker) => marker.test(code)).map(
    (m) => m.source,
  );
}

/** Bundles `entry` for a browser; its code and every module it loaded, relative to the package. */
async function bundle(entry: string) {
  const modules: string[] = [];
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    minify: false,
    throw: false,
    plugins: [
      {
        name: "record-modules",
        setup(build) {
          build.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, async (args) => {
            modules.push(relative(ROOT, args.path));
            return { contents: await Bun.file(args.path).text(), loader: "ts" };
          });
        },
      },
    ],
  });
  const code = result.success
    ? (await Promise.all(result.outputs.map((o) => o.text()))).join("\n")
    : "";
  return { result, code, modules: modules.sort() };
}

describe("the main entry in a browser bundle", () => {
  it("has the encryptor and nothing of a server", async () => {
    const { result, code, modules } = await bundle(join(LIB, "index.ts"));
    expect(result.success).toBe(true);
    expect(code).toContain("function createEncryptor");
    expect(code).toContain("function encryptedFetch");
    expect(serverMarkersIn(code)).toEqual([]);
    expect(modules).toEqual([
      "lib/bytes.ts",
      "lib/encryptor.ts",
      "lib/errors.ts",
      "lib/fetch.ts",
      "lib/format.ts",
      "lib/hpke.ts",
      "lib/index.ts",
      "lib/keys.ts",
      "lib/reply.ts",
      "lib/sha3.ts",
    ]);
  }, 30_000);

  it.each([
    ["server/index.ts", "lib/server/decryptor.ts"],
    ["http/index.ts", "lib/http/route.ts"],
  ])(
    "negative control: %s is caught",
    async (entry, module) => {
      const { result, code, modules } = await bundle(join(LIB, entry));
      expect(modules).toContain(module);
      // Either the browser build refuses the server module, or the markers flag it.
      if (result.success)
        expect(serverMarkersIn(code).length).toBeGreaterThan(0);
    },
    30_000,
  );
});
