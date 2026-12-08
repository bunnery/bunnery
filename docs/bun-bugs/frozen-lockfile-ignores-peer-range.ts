/**
 * `bun install --frozen-lockfile` passes when a workspace's
 * `peerDependencies` range has changed since `bun.lock` was saved, although
 * the lock records that range: the frozen install reports no changes and
 * leaves the old range in place, and the next plain `bun install` rewrites it
 * (oven-sh/bun#50232). A `dependencies` change is refused, as it should be.
 *
 *   bun docs/bun-bugs/frozen-lockfile-ignores-peer-range.ts
 *
 * Builds a one-workspace tree in a temporary directory (nothing it needs is on
 * a registry), locks it, widens the workspace's optional peer range and runs
 * the frozen install. Exits 1 while it passes with the stale lock, 0 once it
 * refuses.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

console.log(`Bun ${Bun.version} (${Bun.revision})`);

const root = mkdtempSync(join(tmpdir(), "bun-frozen-peer-"));
try {
  const write = (path: string, json: unknown): void => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), JSON.stringify(json));
  };
  const member = (range: string) => ({
    name: "a",
    version: "1.0.0",
    peerDependencies: { typescript: range },
    peerDependenciesMeta: { typescript: { optional: true } },
  });
  write("package.json", { name: "root", private: true, workspaces: ["packages/*"] });
  write("packages/a/package.json", member("^5.0.0"));

  const install = (...flags: string[]) =>
    Bun.spawnSync([process.execPath, "install", ...flags], {
      cwd: root,
      env: { ...process.env, BUN_INSTALL_CACHE_DIR: join(root, "cache") },
      stdout: "pipe",
      stderr: "pipe",
    });
  const lockedRange = (): string | undefined =>
    /"typescript": "([^"]*)"/.exec(readFileSync(join(root, "bun.lock"), "utf8"))?.[1];

  install();
  // The lock now says ^5.0.0; package.json is changed under it.
  write("packages/a/package.json", member("^5.0.0 || ^7.0.0"));
  const frozen = install("--frozen-lockfile");
  console.log(
    `bun install --frozen-lockfile exited ${frozen.exitCode}:\n${`${frozen.stdout}${frozen.stderr}`.trim()}`,
  );
  console.log(`bun.lock's range after it: ${lockedRange()}`);
  install();
  console.log(`bun.lock's range after a plain bun install: ${lockedRange()}`);
  process.exit(frozen.exitCode === 0 ? 1 : 0);
} finally {
  rmSync(root, { recursive: true, force: true });
}
