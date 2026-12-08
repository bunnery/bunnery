import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";

/**
 * `bun.lock` records the ranges of the root and of every workspace as their
 * `package.json`s state them (and each workspace's `version`), and the root's
 * catalog. `bun install
 * --frozen-lockfile` fails only when the installed packages would change (one
 * added, one removed, a version changed). An edit that keeps every package at
 * its locked version passes and leaves the lock stale: a loosened
 * `dependencies` range, a widened or newly optional peer, a moved dependency.
 * That is Bun's documented behaviour, not a bug: Bun's install docs
 * (https://bun.com/docs/pm/cli/install, "frozen lockfile") and
 * oven-sh/bun#50232, closed as intended (`npm ci` does the same). This check
 * holds the lock to the manifests, so a range edit lands with its lock.
 */

const REPO = join(import.meta.dir, "..", "..");

/** The dependency groups `bun.lock` records per workspace, as name → range. */
const GROUPS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

/** A workspace as `bun.lock` records it. */
type LockedWorkspace = Partial<
  Record<(typeof GROUPS)[number], Record<string, string>>
> & {
  /** The workspace's `version`, absent for one without. */
  version?: string;
  /** The peers `peerDependenciesMeta` marks optional. */
  optionalPeers?: string[];
};

/** The parts of a `package.json` the lock records. */
type Manifest = Partial<
  Record<(typeof GROUPS)[number], Record<string, string>>
> & {
  /** Its `version`. */
  version?: string;
  /** Its `peerDependenciesMeta`, name → `{ optional }`. */
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  /** The root's workspaces and catalogs. */
  workspaces?:
    | string[]
    | {
        /** The default catalog, name → range. */
        catalog?: Record<string, string>;
        /** Named catalogs, name → (name → range). */
        catalogs?: Record<string, Record<string, string>>;
      };
  /** A top-level default catalog, which Bun also reads. */
  catalog?: Record<string, string>;
  /** Top-level named catalogs. */
  catalogs?: Record<string, Record<string, string>>;
};

/** The lock's parts this check reads. */
interface Lock {
  /** Every workspace by path from the root (`""` is the root). */
  workspaces: Record<string, LockedWorkspace>;
  /** The default catalog. */
  catalog?: Record<string, string>;
  /** Named catalogs. */
  catalogs?: Record<string, Record<string, string>>;
}

/** What to do about a difference, in the failure message. */
const FIX =
  "bun.lock does not match package.json: a frozen install passes when every package keeps its locked version (Bun's documented behaviour), so run a plain bun install and commit bun.lock";

/** The lines where two name → range maps differ, under `label`. */
function compare(
  label: string,
  want: Record<string, string> = {},
  have: Record<string, string> = {},
): string[] {
  const out: string[] = [];
  for (const name of new Set([...Object.keys(want), ...Object.keys(have)])) {
    if (want[name] !== have[name]) {
      out.push(
        `${label} ${name} is ${JSON.stringify(want[name])} in package.json, ${JSON.stringify(have[name])} in bun.lock`,
      );
    }
  }
  return out;
}

/**
 * Where `lockText` differs from the manifests (`manifestOf(path)`, the path
 * from the root, `""` for the root), one line each: the workspace's version,
 * every group's ranges, the optional peers, and the root's catalogs. `catalog:` and `workspace:` entries
 * are compared as written, which is how the lock records them.
 */
export function rangeDrift(
  lockText: string,
  manifestOf: (path: string) => Manifest,
): string[] {
  const lock = Bun.JSONC.parse(lockText) as Lock;
  const drift: string[] = [];
  for (const [path, locked] of Object.entries(lock.workspaces)) {
    const manifest = manifestOf(path);
    const where = path === "" ? "the root" : path;
    if (manifest.version !== locked.version) {
      drift.push(
        `${where}: version is ${JSON.stringify(manifest.version)} in package.json, ${JSON.stringify(locked.version)} in bun.lock`,
      );
    }
    for (const group of GROUPS) {
      drift.push(
        ...compare(`${where}: ${group}`, manifest[group], locked[group]),
      );
    }
    const optional = Object.keys(manifest.peerDependencies ?? {})
      .filter((name) => manifest.peerDependenciesMeta?.[name]?.optional)
      .sort();
    const lockedOptional = [...(locked.optionalPeers ?? [])].sort();
    if (optional.join("\n") !== lockedOptional.join("\n")) {
      drift.push(
        `${where}: optional peers are [${optional.join(", ")}] in package.json, [${lockedOptional.join(", ")}] in bun.lock`,
      );
    }
  }
  const root = manifestOf("");
  const workspaces = Array.isArray(root.workspaces) ? {} : root.workspaces;
  drift.push(
    ...compare(
      "the root: catalog",
      workspaces?.catalog ?? root.catalog,
      lock.catalog,
    ),
  );
  const catalogs = workspaces?.catalogs ?? root.catalogs ?? {};
  for (const name of new Set([
    ...Object.keys(catalogs),
    ...Object.keys(lock.catalogs ?? {}),
  ])) {
    drift.push(
      ...compare(
        `the root: catalog ${name}`,
        catalogs[name],
        lock.catalogs?.[name],
      ),
    );
  }
  return drift;
}

/** The repository's own manifests, by workspace path. */
function repoManifest(path: string): Manifest {
  return JSON.parse(
    readFileSync(join(REPO, path, "package.json"), "utf8"),
  ) as Manifest;
}

/** A manifest of the repository with `edit` applied to the workspace at `at`. */
function edited(at: string, edit: (manifest: Manifest) => Manifest) {
  return (path: string): Manifest =>
    path === at ? edit(repoManifest(path)) : repoManifest(path);
}

const LOCK = readFileSync(join(REPO, "bun.lock"), "utf8");

describe("bun.lock's ranges match package.json", () => {
  it("for the root, every workspace and the catalog", () => {
    const drift = rangeDrift(LOCK, repoManifest);
    expect(drift, drift.length > 0 ? FIX : undefined).toEqual([]);
  });

  it("reads every workspace, with workspace: and catalog: entries among them", () => {
    const lock = Bun.JSONC.parse(LOCK) as Lock;
    expect(Object.keys(lock.workspaces).length).toBeGreaterThanOrEqual(11);
    const ranges = Object.values(lock.workspaces).flatMap((workspace) =>
      GROUPS.flatMap((group) => Object.values(workspace[group] ?? {})),
    );
    expect(ranges).toContain("workspace:^");
    expect(ranges).toContain("catalog:");
    expect(Object.keys(lock.catalog ?? {}).length).toBeGreaterThan(0);
  });

  it("negative control: a lock with one peer range changed is caught", () => {
    const stale = LOCK.replace(
      /("packages\/bun-sql": \{[\s\S]*?"peerDependencies": \{[\s\S]*?"typescript": ")([^"]+)"/,
      '$1^5.9.3"',
    );
    expect(stale).not.toBe(LOCK);
    expect(rangeDrift(stale, repoManifest)).toEqual([
      expect.stringMatching(
        /^packages\/bun-sql: peerDependencies typescript is ".+" in package\.json, "\^5\.9\.3" in bun\.lock$/,
      ),
    ]);
  });

  it("negative control: a loosened dependencies range is caught", () => {
    const drift = rangeDrift(
      LOCK,
      edited("packages/bun-sql", (manifest) => ({
        ...manifest,
        dependencies: {
          ...manifest.dependencies,
          "@kingsleyweb/bun-common": "workspace:*",
        },
      })),
    );
    expect(drift).toEqual([
      'packages/bun-sql: dependencies @kingsleyweb/bun-common is "workspace:*" in package.json, "workspace:^" in bun.lock',
    ]);
  });

  it("negative control: a peer no longer optional in package.json is caught", () => {
    const drift = rangeDrift(
      LOCK,
      edited("packages/bun-sql", (manifest) => ({
        ...manifest,
        peerDependenciesMeta: {
          ...manifest.peerDependenciesMeta,
          mongodb: { optional: false },
        },
      })),
    );
    expect(drift).toEqual([
      expect.stringMatching(/^packages\/bun-sql: optional peers are /),
    ]);
  });

  it("negative control: a workspace version bumped without its lock is caught", () => {
    const drift = rangeDrift(
      LOCK,
      edited("packages/bun-sql", (manifest) => ({
        ...manifest,
        version: "99.0.0",
      })),
    );
    expect(drift).toEqual([
      expect.stringMatching(
        /^packages\/bun-sql: version is "99\.0\.0" in package\.json, ".+" in bun\.lock$/,
      ),
    ]);
  });

  it("negative control: a catalog range changed in the root is caught", () => {
    const drift = rangeDrift(
      LOCK,
      edited("", (manifest) => {
        const workspaces = manifest.workspaces as Exclude<
          Manifest["workspaces"],
          string[] | undefined
        >;
        return {
          ...manifest,
          workspaces: {
            ...workspaces,
            catalog: { ...workspaces.catalog, zod: ">=4" },
          },
        };
      }),
    );
    expect(drift).toEqual([
      expect.stringMatching(
        /^the root: catalog zod is ">=4" in package\.json, ".+" in bun\.lock$/,
      ),
    ]);
  });
});
