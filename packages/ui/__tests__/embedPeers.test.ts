/**
 * Every package an embed entry's source asks for is one its host has: a
 * dependency of @bunnery/ui, or a peer the entry lists in
 * `consumer-check.json`.
 *
 * An embed is TSX source the host bundles, and a bundler resolves every
 * import of every module it reads, before tree-shaking drops the ones the
 * app does not use. So an import that only an unused export needs still
 * fails a host's build when that package is not installed, although
 * the repository's own builds, where every package is installed, never
 * show it. This test records the bare imports the build resolves from
 * inside @bunnery/ui, through a plugin, whether or not they reach the
 * output.
 */
import type { BunPlugin } from "bun";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, sep } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";

const ROOT = join(import.meta.dir, "..");
const MANIFEST = JSON.parse(
  readFileSync(join(ROOT, "package.json"), "utf8"),
) as { name: string; dependencies: Record<string, string> };
const CONSUMER = JSON.parse(
  readFileSync(join(ROOT, "consumer-check.json"), "utf8"),
) as { entries: { spelling: string; peers?: string[] }[] };

/**
 * Where the one-import apps are written: an app's own package scope, under
 * the package's `node_modules`, so `@bunnery/ui/…` resolves as a host's
 * import does.
 */
const WORK = (() => {
  const base = join(ROOT, "node_modules", ".cache");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "embed-peers-"));
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "embed-peers-app", private: true }),
  );
  return dir;
})();
afterAll(() => rmSync(WORK, { recursive: true, force: true }));

let apps = 0;

/** The embed entries and their listed peers. */
const EMBEDS = CONSUMER.entries.filter((entry) =>
  entry.spelling.endsWith("/embed"),
);

/** The package a bare specifier names: `@scope/name` or `name`. */
function packageOf(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0]!;
}

/** The packages the build of `code` resolves from @bunnery/ui's own files. */
async function resolvedPackages(code: string): Promise<Set<string>> {
  const asked = new Set<string>();
  const record: BunPlugin = {
    name: "record-bare-imports",
    setup(build) {
      build.onResolve({ filter: /^[^./]/ }, (args) => {
        const fromPackage =
          args.importer.startsWith(`${ROOT}${sep}`) &&
          !args.importer.includes(`${sep}node_modules${sep}`);
        if (fromPackage && !args.path.startsWith("bun:"))
          asked.add(packageOf(args.path));
        return undefined;
      });
    },
  };
  const entry = join(WORK, `app-${apps++}.ts`);
  writeFileSync(entry, code);
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    format: "esm",
    throw: false,
    plugins: [record],
  });
  if (!result.success) throw new AggregateError(result.logs, "bundle failed");
  return asked;
}

/** The packages `asked` names that a host of `peers` may not have. */
function missing(asked: Set<string>, peers: readonly string[]): string[] {
  const allowed = new Set([
    MANIFEST.name,
    ...Object.keys(MANIFEST.dependencies),
    ...peers,
  ]);
  return [...asked].filter((name) => !allowed.has(name)).sort();
}

describe("the embeds' imports", () => {
  it("finds the embed entries", () => {
    expect(EMBEDS.map((entry) => entry.spelling).sort()).toEqual([
      `${MANIFEST.name}/auth/embed`,
      `${MANIFEST.name}/docs/embed`,
      `${MANIFEST.name}/idle/embed`,
      `${MANIFEST.name}/jobs/embed`,
      `${MANIFEST.name}/security/embed`,
    ]);
  });

  for (const entry of EMBEDS) {
    it(`${entry.spelling} asks only for its dependencies and listed peers`, async () => {
      const asked = await resolvedPackages(
        `export * from "${entry.spelling}";\n`,
      );
      expect(asked.size, "the build resolved bare imports").toBeGreaterThan(0);
      expect(missing(asked, entry.peers ?? [])).toEqual([]);
    });
  }

  it("negative control: an import that tree-shaking drops is still recorded", async () => {
    // The docs router's `Routes` needs the query client; importing only its
    // `Link` uses none of it, and the build still resolves the import.
    const asked = await resolvedPackages(
      `import { Link } from "${MANIFEST.name}/docs/embed/router";\nexport const L = Link;\n`,
    );
    expect(asked.has("@tanstack/react-query")).toBe(true);
    expect(missing(asked, ["react", "react-dom"])).toEqual([
      "@tanstack/react-query",
    ]);
  });

  it("negative control: the jobs embed without its listed query client fails", async () => {
    const jobs = EMBEDS.find((entry) =>
      entry.spelling.endsWith("/jobs/embed"),
    )!;
    const asked = await resolvedPackages(`export * from "${jobs.spelling}";\n`);
    const peers = (jobs.peers ?? []).filter(
      (peer) => peer !== "@tanstack/react-query",
    );
    expect(missing(asked, peers)).toEqual(["@tanstack/react-query"]);
  });
});
