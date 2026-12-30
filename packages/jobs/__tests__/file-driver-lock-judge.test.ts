import type { FileHandle } from "node:fs/promises";
import { open, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, describe, expect, it } from "bun:test";
import { FileDriver } from "../lib/drivers/file-driver";
import { encodeName, encodeSegment } from "../lib/drivers/file-names";
import { makeTmpDir, testNamespace } from "./helpers";

/**
 * The file driver's write lock, judged while it changes hands.
 *
 * A waiter that found the lock taken used to read the file's age, then its
 * owner, as two reads of whatever was at the path. Between them the holder
 * could release and the next holder create its lock, which is empty for an
 * instant before its owner is written. So the waiter judged the new, empty
 * lock by the old one's age: an owner-less lock older than a second, which
 * reads as abandoned. It moved the live lock aside, and when a third process
 * took the freed path before the lock could go back, two processes held it
 * and both compare-and-sets won: a summon group's charge counted once for
 * two summons (8 calls against a limit of 5 in a loaded run).
 *
 * The driver's test seams hold the waiter at each step, so the interleaving
 * is forced rather than hoped for, and every case asserts its seams ran.
 */

/**
 * The driver's lock seams. Registered rather than exported; the descriptions
 * must match the driver's.
 */
const JUDGE_GATE = Symbol.for("bun-jobs: FileDriver lockFile judge gate");
const BREAK_GATE = Symbol.for("bun-jobs: FileDriver lockFile break gate");

/** Sets (or, with `undefined`, clears) one of `driver`'s lock seams. */
function setGate(
  driver: FileDriver,
  key: symbol,
  gate: (() => Promise<void>) | undefined,
): void {
  Reflect.set(driver, key, gate);
}

const QUEUE = "lock-judge";

const cleanups: (() => Promise<void>)[] = [];

afterAll(async () => {
  await Promise.allSettled(cleanups.map(async (cleanup) => await cleanup()));
});

/** A fresh root, a driver over it, and a queue whose `counter` is at version 1. */
async function setup(): Promise<{
  driver: FileDriver;
  q: { ns: string; queue: string };
  lock: string;
}> {
  const tmp = await makeTmpDir("bun-jobs-lock-judge");
  const ns = testNamespace("lock-judge");
  const q = { ns, queue: QUEUE };
  const driver = new FileDriver({ root: tmp.path });
  cleanups.push(async () => {
    await driver.close();
    await tmp.cleanup();
  });
  await driver.ensureQueue(q);
  expect(await driver.setQueueState(q, "counter", "initial", null)).toBe(1);
  const lock = join(
    tmp.path,
    encodeSegment(ns),
    "queues",
    encodeSegment(QUEUE),
    "state",
    `${encodeName("counter")}.lock`,
  );
  return { driver, q, lock };
}

/** This process's lock host, as the driver writes it: the host and its pid namespace. */
async function thisHost(): Promise<string> {
  let namespace = "";
  try {
    const { readlink } = await import("node:fs/promises");
    namespace = await readlink("/proc/self/ns/pid");
  } catch {
    // No procfs: the host name alone, as the driver does.
  }
  return `${hostname()}/${namespace}`;
}

/** A lock owner's text naming this (live) process. */
async function liveOwner(token: string): Promise<string> {
  return JSON.stringify({ token, pid: process.pid, host: await thisHost() });
}

/** Resolves `"pending"` if `work` has not settled within `ms`. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | "pending"> {
  return await Promise.race([
    work,
    Bun.sleep(ms).then(() => "pending" as const),
  ]);
}

describe("file driver: a write lock judged while it changes hands", () => {
  it("never moves aside the next holder's lock, still empty, by the last holder's age", async () => {
    const { driver, q, lock } = await setup();

    // X holds the lock, alive but paused: its file is 3 s old.
    await writeFile(lock, await liveOwner("x"), { flag: "wx" });
    const past = (Date.now() - 3_000) / 1000;
    await utimes(lock, past, past);

    let judged = 0;
    let broken = 0;
    let y: FileHandle | undefined;
    let yIno = 0;
    const swapped = Promise.withResolvers<FileHandle>();
    setGate(driver, JUDGE_GATE, async () => {
      judged += 1;
      if (judged !== 1) return;
      // While the waiter reads it, X releases and Y creates its lock: on the
      // disk, but its owner not yet written.
      await unlink(lock);
      y = await open(lock, "wx");
      yIno = (await y.stat()).ino;
      swapped.resolve(y);
    });
    setGate(driver, BREAK_GATE, async () => {
      broken += 1;
      // The lock moved aside, Y writes its owner into it and Z takes the
      // freed path, so it cannot go back.
      await y?.write(await liveOwner("y"));
      await writeFile(lock, await liveOwner("z"), { flag: "wx" });
    });

    const waiter = driver.setQueueState(q, "counter", "waiter", 1);
    // Y writes its owner, holds the lock a while, and releases it.
    const yWorks = (async () => {
      const held = await swapped.promise;
      await Bun.sleep(100);
      if (broken === 0) await held.write(await liveOwner("y"));
      expect(await within(waiter, 600), "the waiter, while Y holds").toBe(
        "pending",
      );
      // Y's lock is the one at the path all along.
      expect((await stat(lock)).ino, "Y's lock at the path").toBe(yIno);
      await held.close();
      await unlink(lock);
    })();

    await yWorks;
    expect(await waiter, "the waiter once Y released").toBe(2);
    expect(judged, "the judge seam ran").toBeGreaterThan(0);
    expect(broken, "a lock moved aside").toBe(0);
  }, 20_000);

  it("never judges the next holder, from another host, by the last holder's age", async () => {
    const { driver, q, lock } = await setup();

    // X holds the lock, alive but paused: its file is 3 s old.
    await writeFile(lock, await liveOwner("x"), { flag: "wx" });
    const past = (Date.now() - 3_000) / 1000;
    await utimes(lock, past, past);

    // Y is a process on another host: its lock is judged by its age alone.
    const elsewhere = JSON.stringify({
      token: "y",
      pid: 1,
      host: "another-host/pid:[1]",
    });
    let judged = 0;
    let broken = 0;
    const swapped = Promise.withResolvers<number>();
    setGate(driver, JUDGE_GATE, async () => {
      judged += 1;
      if (judged !== 1) return;
      // While the waiter reads it, X releases and Y takes the lock.
      await unlink(lock);
      await writeFile(lock, elsewhere, { flag: "wx" });
      swapped.resolve((await stat(lock)).ino);
    });
    setGate(driver, BREAK_GATE, async () => {
      broken += 1;
      // The lock moved aside, Z takes the freed path, so it cannot go back.
      await writeFile(lock, await liveOwner("z"), { flag: "wx" });
    });

    const waiter = driver.setQueueState(q, "counter", "waiter", 1);
    const yIno = await swapped.promise;
    expect(await within(waiter, 600), "the waiter, while Y holds").toBe(
      "pending",
    );
    expect((await stat(lock)).ino, "Y's lock at the path").toBe(yIno);
    await unlink(lock);

    expect(await waiter, "the waiter once Y released").toBe(2);
    expect(judged, "the judge seam ran").toBeGreaterThan(0);
    expect(broken, "a lock moved aside").toBe(0);
  }, 20_000);

  it("negative control: a lock a dead holder left, which says so, is still broken at once", async () => {
    const { driver, q, lock } = await setup();
    // A holder on this host that is gone (pid 2^22 + 1 is past Linux's last).
    await writeFile(
      lock,
      JSON.stringify({ token: "dead", pid: 4_194_305, host: await thisHost() }),
      { flag: "wx" },
    );
    const past = (Date.now() - 3_000) / 1000;
    await utimes(lock, past, past);
    let broken = 0;
    setGate(driver, BREAK_GATE, async () => {
      broken += 1;
    });

    const started = Date.now();
    expect(await driver.setQueueState(q, "counter", "after", 1)).toBe(2);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(broken, "the dead holder's lock moved aside").toBe(1);
  }, 20_000);

  it("breaks an empty lock a crash left between its create and its write, once it is past the live-holder ceiling", async () => {
    const { driver, q, lock } = await setup();
    // Empty, and untouched for longer than a live holder may go untouched.
    await writeFile(lock, "", { flag: "wx" });
    const past = (Date.now() - 11_000) / 1000;
    await utimes(lock, past, past);

    const started = Date.now();
    expect(await driver.setQueueState(q, "counter", "after", 1)).toBe(2);
    expect(Date.now() - started).toBeLessThan(5_000);
  }, 20_000);

  it("leaves an empty lock 3 s old alone: its creator may still be writing its owner", async () => {
    const { driver, q, lock } = await setup();
    await writeFile(lock, "", { flag: "wx" });
    const past = (Date.now() - 3_000) / 1000;
    await utimes(lock, past, past);

    const waiter = driver.setQueueState(q, "counter", "waiter", 1);
    expect(await within(waiter, 2_000)).toBe("pending");
    // Its creator never writes: past the ceiling, it is broken after all.
    expect(await waiter).toBe(2);
  }, 30_000);
});
