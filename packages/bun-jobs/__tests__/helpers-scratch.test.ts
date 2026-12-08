/**
 * The sweep that removes a stopped run's scratch directory, which
 * `container-docker.test.ts` runs at load: a run killed by a signal never
 * reaches its own `afterAll`, and its directory stayed in the checkout.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, describe, expect, it } from "bun:test";
import { pidAlive, sweepDeadScratch } from "./helpers/scratch";

const PREFIX = ".container-scratch-";
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** A directory holding one scratch directory per pid, each with a marker file. */
function layout(pids: (number | string)[]): string {
  const root = mkdtempSync(join(tmpdir(), "bun-jobs-scratch-"));
  roots.push(root);
  for (const pid of pids) {
    const dir = join(root, `${PREFIX}${pid}`, "abc123");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "started"), "");
  }
  mkdirSync(join(root, "unrelated"));
  return root;
}

/** The pid of a process that has exited. */
function deadPid(): number {
  const child = Bun.spawnSync(["true"]);
  expect(child.exitCode).toBe(0);
  expect(pidAlive(child.pid)).toBe(false);
  return child.pid;
}

describe("sweepDeadScratch", () => {
  it("removes an ended run's directory and keeps a live run's", () => {
    const dead = deadPid();
    const root = layout([dead, process.pid]);
    expect(sweepDeadScratch(root, PREFIX)).toEqual([`${PREFIX}${dead}`]);
    expect(existsSync(join(root, `${PREFIX}${dead}`))).toBe(false);
    expect(
      existsSync(join(root, `${PREFIX}${process.pid}`, "abc123", "started")),
    ).toBe(true);
    expect(existsSync(join(root, "unrelated"))).toBe(true);
  });

  it("keeps a name that ends in no pid, and answers [] for a missing directory", () => {
    const root = layout(["abc", "0", "-4"]);
    expect(sweepDeadScratch(root, PREFIX, () => false)).toEqual([]);
    expect(sweepDeadScratch(join(root, "missing"), PREFIX)).toEqual([]);
  });

  it("asks whether each pid is alive (negative control: every run alive, nothing goes)", () => {
    const dead = deadPid();
    const root = layout([dead]);
    const asked: number[] = [];
    expect(
      sweepDeadScratch(root, PREFIX, (pid) => {
        asked.push(pid);
        return true;
      }),
    ).toEqual([]);
    expect(asked).toEqual([dead]);
    expect(existsSync(join(root, `${PREFIX}${dead}`))).toBe(true);
  });

  it("reads this process as alive, and a pid owned by another user too", () => {
    expect(pidAlive(process.pid)).toBe(true);
    // pid 1 is root's: kill(1, 0) is EPERM for an ordinary user, alive.
    expect(pidAlive(1)).toBe(true);
  });
});
