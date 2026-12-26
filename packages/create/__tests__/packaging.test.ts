/**
 * The published shape: `exports`, the bin, the declaration build, the one
 * dependency, and the templates in the tarball's `files`.
 *
 * The end-to-end proof is the consumer check against a packed tarball
 * (`bun scripts/consumer-check.ts packages/create` from the repo root) and
 * the scaffold matrix, which runs the real `bun create bunnery`; both are
 * too slow for `bun test`. These are the invariants they depend on, cheap
 * enough to hold on every run.
 */

import type { CheckConfig } from "../scripts/build-declarations";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { Glob } from "bun";
import { describe, expect, it } from "bun:test";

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
  /** The package's name. */
  name: string;
  /** Its version. */
  version: string;
  /** The `exports` map. */
  exports: Record<string, string | Conditions>;
  /** The commands it installs. */
  bin: Record<string, string>;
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
  /** Runtime dependencies. */
  dependencies?: Record<string, string>;
  /** Peers: optional ones only. */
  peerDependencies?: Record<string, string>;
  /** Which peers are optional. */
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  /** Publishing settings. */
  publishConfig?: { access?: string };
}

const manifest = (await Bun.file(
  join(ROOT, "package.json"),
).json()) as Manifest;

const checkConfig = (await Bun.file(
  join(ROOT, "consumer-check.json"),
).json()) as CheckConfig;

/**
 * The runtime dependencies, each pinned exactly: `@clack/prompts` draws the
 * prompts at a terminal (the maintainer's choice over prompts written
 * here). An exact pin, so a release of it never changes what a published
 * version of this package does.
 */
const DEPENDENCIES = ["@clack/prompts"];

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

describe("dependencies", () => {
  it("are the prompt library alone, pinned exactly", () => {
    expect(Object.keys(manifest.dependencies ?? {}).sort()).toEqual(
      DEPENDENCIES,
    );
    for (const range of Object.values(manifest.dependencies ?? {})) {
      expect(range).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it("has optional peers only", () => {
    for (const name of Object.keys(manifest.peerDependencies ?? {})) {
      expect({
        name,
        optional: manifest.peerDependenciesMeta?.[name]?.optional,
      }).toEqual({ name, optional: true });
    }
  });

  // The source, not just the manifest: an import of a package the manifest
  // does not declare would still resolve in the workspace and pass the tests.
  it("imports nothing from lib/ but its own modules, node:*, bun and its dependencies", async () => {
    const transpiler = new Bun.Transpiler({ loader: "ts" });
    const found: string[] = [];
    for await (const file of new Glob("**/*.ts").scan(join(ROOT, "lib"))) {
      const source = readFileSync(join(ROOT, "lib", file), "utf8").replace(
        /^#!.*/,
        "",
      );
      for (const { path } of transpiler.scanImports(source)) {
        const allowed =
          path.startsWith(".") ||
          path.startsWith("node:") ||
          path === "bun" ||
          DEPENDENCIES.some(
            (dep) => path === dep || path.startsWith(`${dep}/`),
          );
        if (!allowed) found.push(`${file}: ${path}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("declares Bun's floor", () => {
    expect(manifest.engines?.bun).toBe(">=1.4.2");
  });
});

describe("the bin", () => {
  it("is one command, a Bun-run TypeScript file that exists", () => {
    const bins = Object.entries(manifest.bin);
    expect(bins).toHaveLength(1);
    const [[, file] = ["", ""]] = bins;
    const path = join(ROOT, file);
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, "utf8").split("\n")[0]).toBe(
      "#!/usr/bin/env bun",
    );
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

  it("has the root as its one public entry", () => {
    const publicKeys = Object.keys(manifest.exports).filter(
      (key) => !key.startsWith("./lib") && key !== "./package.json",
    );
    expect(publicKeys).toEqual(["."]);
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

  it("keeps main on the source and types on the declarations, and publishes the templates", () => {
    expect(manifest.main).toBe("lib/index.ts");
    expect(manifest.types).toBe("dts/index.d.ts");
    expect(manifest.files).toEqual(["dts", "lib", "templates"]);
    expect(manifest.publishConfig?.access).toBe("public");
  });
});

describe("the consumer check", () => {
  it("checks the root entry, as a Bun entry", () => {
    const entries = checkConfig.entries ?? [];
    const root = entries.find((e) => e.spelling === manifest.name);
    expect(root).toBeDefined();
    expect((root as { browser?: boolean }).browser).toBeUndefined();
  });
});
