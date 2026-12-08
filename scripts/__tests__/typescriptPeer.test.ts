import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";

/**
 * Every package that declares an optional `typescript` peer declares the same
 * range, and that range admits each TypeScript major consumer-check runs
 * (`--typescript`): 5.9, 6.0 and 7.0. npm treats an installed optional peer
 * outside its range as a conflict (`ERESOLVE`), so a range that stops short of
 * a checked major refuses projects on a compiler the declarations pass
 * (#1068: `^5.9.3 || ^6.0.0` refused TypeScript 7.0.2, npm's `latest`).
 */

const PACKAGES = join(import.meta.dir, "..", "..", "packages");

/** The compilers the declarations are checked with, one per supported major. */
const CHECKED = ["5.9.3", "6.0.3", "7.0.2"];

/** Each package's `typescript` peer range, by package directory. */
async function peerRanges(): Promise<Map<string, string>> {
  const ranges = new Map<string, string>();
  for (const entry of readdirSync(PACKAGES, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = Bun.file(join(PACKAGES, entry.name, "package.json"));
    if (!(await file.exists())) continue;
    const manifest = (await file.json()) as {
      peerDependencies?: Record<string, string>;
    };
    const range = manifest.peerDependencies?.typescript;
    if (range !== undefined) ranges.set(entry.name, range);
  }
  return ranges;
}

/** The checked compilers `range` refuses. */
function refused(range: string): string[] {
  return CHECKED.filter((version) => !Bun.semver.satisfies(version, range));
}

describe("the typescript peer range", () => {
  it("is one range across the packages, admitting every checked major", async () => {
    const ranges = await peerRanges();
    expect(ranges.size).toBeGreaterThanOrEqual(9);
    expect(new Set(ranges.values()).size).toBe(1);
    for (const [name, range] of ranges) {
      expect([name, refused(range)]).toEqual([name, []]);
    }
  });

  it("negative control: the old range refuses TypeScript 7", () => {
    expect(refused("^5.9.3 || ^6.0.0")).toEqual(["7.0.2"]);
  });
});
