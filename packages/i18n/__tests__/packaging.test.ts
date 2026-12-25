/**
 * The published shape: `exports`, the declaration build, and no dependency.
 *
 * The end-to-end proof is the consumer check against a packed tarball
 * (`bun scripts/consumer-check.ts packages/i18n` from the repo root), which
 * is too slow for `bun test`. These are the invariants that check depends
 * on, cheap enough to hold on every run, and the property the package is
 * built around: an app or a browser installing it installs nothing else.
 */

import type { CheckConfig } from "../scripts/build-declarations";
import { existsSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { Glob } from "bun";
import { describe, expect, it } from "bun:test";
import { ENTRIES } from "./entries";

const ROOT = resolve(import.meta.dir, "..");

/** One conditional `exports` entry. */
interface Conditions {
  /** In-repo source, selected by the repo's `customConditions`. */
  "@bunnery/source": string;
  /** The built declaration. */
  types: string;
  /** What Bun runs. */
  default: string;
}

/** The fields of `package.json` read here. */
interface Manifest {
  /** The `exports` map. */
  exports: Record<string, string | Conditions>;
  /** What is published. */
  files: string[];
  /** The runtime entry. */
  main: string;
  /** The declaration entry. */
  types: string;
  /** Whether a module runs anything at load. */
  sideEffects?: unknown;
  /** The Bun floor. */
  engines?: Record<string, string>;
  /** Runtime dependencies: none. */
  dependencies?: Record<string, string>;
  /** Bundled dependencies: none. */
  bundleDependencies?: string[] | boolean;
  /** Bundled dependencies, the other spelling: none. */
  bundledDependencies?: string[] | boolean;
  /** Optional dependencies: none. */
  optionalDependencies?: Record<string, string>;
  /** Peers: optional ones only. */
  peerDependencies?: Record<string, string>;
  /** Which peers are optional. */
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

const manifest = (await Bun.file(
  join(ROOT, "package.json"),
).json()) as Manifest;

const checkConfig = (await Bun.file(
  join(ROOT, "consumer-check.json"),
).json()) as CheckConfig;

/** The optional peers the entries name, with the environment's types and TypeScript. */
const PEERS = [
  ...new Set([...ENTRIES.flatMap((e) => e.peers), "@types/bun", "typescript"]),
].sort();

/**
 * Everything a consumer's install would add because of `pkg`: its runtime,
 * optional and bundled dependencies, and its peers that are not optional.
 */
function installedWith(pkg: Manifest): string[] {
  const bundled = pkg.bundleDependencies ?? pkg.bundledDependencies;
  return [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.optionalDependencies ?? {}),
    ...(Array.isArray(bundled) ? bundled : bundled === true ? ["*"] : []),
    ...Object.keys(pkg.peerDependencies ?? {}).filter(
      (name) => pkg.peerDependenciesMeta?.[name]?.optional !== true,
    ),
  ].sort();
}

/** Directories under `lib/` that have an `index.ts`, as `./lib/...` subpaths. */
function directoryEntries(dir = join(ROOT, "lib")): string[] {
  const found: string[] = [];
  if (existsSync(join(dir, "index.ts"))) {
    found.push(`./${relative(ROOT, dir)}`);
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory())
      found.push(...directoryEntries(join(dir, entry.name)));
  }
  return found;
}

describe("no dependency", () => {
  it("makes a consumer install nothing else", () => {
    expect(installedWith(manifest)).toEqual([]);
  });

  it("negative control: a dependency, a required peer or a bundled one is caught", () => {
    expect(
      installedWith({ ...manifest, dependencies: { "left-pad": "1" } }),
    ).toEqual(["left-pad"]);
    expect(
      installedWith({
        ...manifest,
        peerDependencies: { ...manifest.peerDependencies, zod: "^4" },
      }),
    ).toEqual(["zod"]);
    expect(
      installedWith({
        ...manifest,
        optionalDependencies: { fsevents: "2" },
        bundleDependencies: ["x"],
      }),
    ).toEqual(["fsevents", "x"]);
  });

  it("has optional peers only: those an entry names, the environment's types and TypeScript", () => {
    expect(Object.keys(manifest.peerDependencies ?? {}).sort()).toEqual(PEERS);
  });

  // The source, not just the manifest: an import of a package the manifest
  // does not declare would still resolve in the workspace and pass the tests.
  it("imports nothing from lib/ but its own modules and the peers its entries name", async () => {
    const transpilers = {
      ts: new Bun.Transpiler({ loader: "ts" }),
      tsx: new Bun.Transpiler({ loader: "tsx" }),
    };
    const found: string[] = [];
    for await (const file of new Glob("**/*.{ts,tsx}").scan(
      join(ROOT, "lib"),
    )) {
      const source = (await Bun.file(join(ROOT, "lib", file)).text())
        // The scan refuses a command's shebang.
        .replace(/^#!.*/, "");
      // Type-only imports are erased by the scan; the declarations' imports
      // are checked by the build's own verify step.
      const transpiler = file.endsWith(".tsx")
        ? transpilers.tsx
        : transpilers.ts;
      for (const { path } of transpiler.scanImports(source)) {
        const allowed =
          path.startsWith(".") ||
          PEERS.some((peer) => path === peer || path.startsWith(`${peer}/`)) ||
          // The command line runs on Bun alone.
          (file.startsWith("cli/") &&
            (path.startsWith("node:") || path === "bun")) ||
          // The test helpers are a `bun:test` suite.
          (file.startsWith("testing/") && path === "bun:test");
        if (!allowed) found.push(`${file}: ${path}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("declares Bun's floor", () => {
    expect(manifest.engines?.bun).toBe(">=1.4.2");
  });
});

describe("package.json exports", () => {
  const conditional = Object.entries(manifest.exports).filter(
    (entry): entry is [string, Conditions] => typeof entry[1] === "object",
  );

  it("lists the source condition first, then types, then default, in every entry", () => {
    for (const [, conditions] of conditional) {
      expect(Object.keys(conditions)).toEqual([
        "@bunnery/source",
        "types",
        "default",
      ]);
      expect(conditions["@bunnery/source"]).toBe(conditions.default);
    }
  });

  it("maps every types target to the dts/ mirror of its lib/ source", () => {
    for (const [, { types, default: source }] of conditional) {
      expect(types).toBe(
        source.replace(/^\.\/lib\//, "./dts/").replace(/\.ts$/, ".d.ts"),
      );
    }
  });

  it("points every literal runtime target at a file that exists", () => {
    for (const [key, { default: source }] of conditional) {
      if (key.includes("*")) continue;
      expect(existsSync(join(ROOT, source))).toBe(true);
    }
  });

  it("gives every directory with an index its own key", () => {
    for (const dir of directoryEntries()) {
      expect(manifest.exports[dir]).toBeDefined();
    }
    expect(manifest.exports["."]).toEqual(manifest.exports["./lib"]);
  });

  it("has a key for each public entry, at its source, and no other public key", () => {
    const publicKeys = Object.keys(manifest.exports).filter(
      (key) => !key.startsWith("./lib") && key !== "./package.json",
    );
    expect(publicKeys.sort()).toEqual(ENTRIES.map((e) => e.key).sort());
    for (const entry of ENTRIES) {
      const conditions = manifest.exports[entry.key] as Conditions;
      expect(conditions.default).toBe(`./${entry.file}`);
    }
  });

  it("keeps the deep-import patterns and package.json", () => {
    for (const key of [
      "./lib/*.ts",
      "./lib/*.js",
      "./lib/*",
      "./package.json",
    ]) {
      expect(manifest.exports[key]).toBeDefined();
    }
  });

  it("keeps main on the source and types on the declarations, both published", () => {
    expect(manifest.main).toBe("lib/index.ts");
    expect(manifest.types).toBe("dts/index.d.ts");
    expect(manifest.files).toEqual(expect.arrayContaining(["dts", "lib"]));
  });
});

describe("the consumer check", () => {
  /** The consumer check's entries, with the fields read here. */
  const entries = (checkConfig.entries ?? []) as (NonNullable<
    CheckConfig["entries"]
  >[number] & { browser?: boolean })[];

  it("checks every public entry", () => {
    const spellings = entries.map((e) => e.spelling);
    for (const entry of ENTRIES) {
      expect(spellings).toContain(
        entry.key === "."
          ? "@bunnery/i18n"
          : `@bunnery/i18n${entry.key.slice(1)}`,
      );
    }
  });

  it("checks a browser entry as one, and an entry with a peer with that peer alone", () => {
    for (const { spelling, browser, peers = [] } of entries) {
      const key =
        spelling === "@bunnery/i18n"
          ? "."
          : `.${spelling.slice("@bunnery/i18n".length)}`;
      // A deep spelling into lib/ belongs to the row of the entry whose
      // folder it is in (`lib/http/…` to `./http`), else to the root's.
      const folder = /^\.\/lib\/([^/.]+)\//.exec(`${key}/`)?.[1];
      const entry =
        ENTRIES.find((e) => e.key === key) ??
        ENTRIES.find(
          (e) => e.key !== "." && e.file.startsWith(`lib/${folder}/`),
        ) ??
        ENTRIES.find((e) => e.key === ".")!;
      expect({ spelling, browser, peers }).toEqual({
        spelling,
        browser: entry.browser ? true : undefined,
        peers: [...entry.peers],
      });
    }
  });
});
