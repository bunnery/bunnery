import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

/**
 * Whether a process with this pid is alive. `kill(pid, 0)` sends nothing:
 * it throws `ESRCH` for no such process, and `EPERM` for one that exists
 * but belongs to someone else (alive, then).
 */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Removes the per-run scratch directories `<dir>/<prefix><pid>` whose run
 * has ended, and returns their names. A run removes its own directory in
 * `afterAll`, but a run stopped by a signal (`timeout`, a stopped
 * `test:seeded`, a killed shell) never reaches it, and its directory would
 * stay in the checkout for good. A directory whose pid is alive is another
 * run's, or this one's, and is kept; so is a name that ends in no pid.
 */
export function sweepDeadScratch(
  /** The directory holding the scratch directories. */
  dir: string,
  /** Their name before the pid, e.g. `.container-scratch-`. */
  prefix: string,
  /** Whether a pid's run is still going; {@link pidAlive} by default. */
  alive: (pid: number) => boolean = pidAlive,
): string[] {
  const removed: string[] = [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return removed;
  }
  for (const name of names) {
    if (!name.startsWith(prefix)) {
      continue;
    }
    const pid = Number(name.slice(prefix.length));
    if (!Number.isSafeInteger(pid) || pid <= 0 || alive(pid)) {
      continue;
    }
    rmSync(join(dir, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}
