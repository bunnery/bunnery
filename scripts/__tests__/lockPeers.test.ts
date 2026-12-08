import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";

/**
 * `bun.lock` records each workspace's `peerDependencies` and, as
 * `optionalPeers`, which of them `peerDependenciesMeta` marks optional. A
 * change to either in a `package.json` alone passes
 * `bun install --frozen-lockfile` with the lock left stale (oven-sh/bun#50232,
 * `docs/bun-bugs/frozen-lockfile-ignores-peer-range.md`), so the gate's frozen
 * install cannot catch it. This check does, until Bun does.
 */

const REPO = join(import.meta.dir, "..", "..");

/** A workspace's peers as `bun.lock` records them. */
interface LockedWorkspace {
  /** The workspace's `peerDependencies`, name → range. */
  peerDependencies?: Record<string, string>;
  /** The peers `peerDependenciesMeta` marks optional. */
  optionalPeers?: string[];
}

/** The parts of a workspace's `package.json` the lock records for its peers. */
interface Manifest {
  /** Its `peerDependencies`, name → range. */
  peerDependencies?: Record<string, string>;
  /** Its `peerDependenciesMeta`, name → `{ optional }`. */
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

/** How to fix a drift, in every message. */
const FIX =
  "bun.lock is stale (bun install --frozen-lockfile does not notice: oven-sh/bun#50232): run a plain bun install and commit bun.lock";

/**
 * Where the peers `lockText` records for each workspace differ from the
 * workspace's manifest (`manifestOf(path)`, the path relative to the root,
 * `""` for the root), one line each.
 */
export function peerDrift(
  lockText: string,
  manifestOf: (path: string) => Manifest,
): string[] {
  const lock = Bun.JSONC.parse(lockText) as {
    workspaces: Record<string, LockedWorkspace>;
  };
  const drift: string[] = [];
  for (const [path, locked] of Object.entries(lock.workspaces)) {
    const manifest = manifestOf(path);
    const where = path === "" ? "the root" : path;
    const want = manifest.peerDependencies ?? {};
    const have = locked.peerDependencies ?? {};
    for (const name of new Set([...Object.keys(want), ...Object.keys(have)])) {
      if (want[name] !== have[name]) {
        drift.push(
          `${where}: peer ${name} is ${JSON.stringify(want[name])} in package.json, ${JSON.stringify(have[name])} in bun.lock`,
        );
      }
    }
    const optional = Object.keys(want)
      .filter((name) => manifest.peerDependenciesMeta?.[name]?.optional)
      .sort();
    const lockedOptional = [...(locked.optionalPeers ?? [])].sort();
    if (optional.join("\n") !== lockedOptional.join("\n")) {
      drift.push(
        `${where}: optional peers are [${optional.join(", ")}] in package.json, [${lockedOptional.join(", ")}] in bun.lock`,
      );
    }
  }
  return drift;
}

/** The repository's own manifests, by workspace path. */
function repoManifest(path: string): Manifest {
  return JSON.parse(
    readFileSync(join(REPO, path, "package.json"), "utf8"),
  ) as Manifest;
}

const LOCK = readFileSync(join(REPO, "bun.lock"), "utf8");

describe("bun.lock's workspace peers (oven-sh/bun#50232)", () => {
  it("match every workspace's package.json", () => {
    const drift = peerDrift(LOCK, repoManifest);
    expect(drift, drift.length > 0 ? FIX : undefined).toEqual([]);
  });

  it("checks every workspace with peers", () => {
    const lock = Bun.JSONC.parse(LOCK) as {
      workspaces: Record<string, LockedWorkspace>;
    };
    const withPeers = Object.values(lock.workspaces).filter(
      (workspace) => workspace.peerDependencies,
    );
    expect(withPeers.length).toBeGreaterThanOrEqual(9);
  });

  it("negative control: a lock with one peer range changed is caught", () => {
    const stale = LOCK.replace(
      /("packages\/bun-sql": \{[\s\S]*?"peerDependencies": \{[\s\S]*?"typescript": ")([^"]+)"/,
      '$1^5.9.3"',
    );
    expect(stale).not.toBe(LOCK);
    expect(peerDrift(stale, repoManifest)).toEqual([
      expect.stringMatching(
        /^packages\/bun-sql: peer typescript is ".+" in package\.json, "\^5\.9\.3" in bun\.lock$/,
      ),
    ]);
  });

  it("negative control: a peer no longer optional in package.json is caught", () => {
    const drift = peerDrift(LOCK, (path) => {
      const manifest = repoManifest(path);
      if (path !== "packages/bun-sql") return manifest;
      return {
        ...manifest,
        peerDependenciesMeta: {
          ...manifest.peerDependenciesMeta,
          mongodb: { optional: false },
        },
      };
    });
    expect(drift).toEqual([
      expect.stringMatching(/^packages\/bun-sql: optional peers are /),
    ]);
  });
});
