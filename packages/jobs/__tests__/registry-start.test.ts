import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, DriverError, MemoryDriver } from "../lib/index";
import { testNamespace, waitFor } from "./helpers";

/**
 * `BunJobs.start()` against a backend it cannot reach (#1427): it rejects
 * with the driver's error rather than resolving and leaving the failure to
 * an unhandled rejection, leaves nothing running, and a later call tries
 * again. It resolves only once the worker is ready.
 */

const contexts: BunJobs[] = [];

afterEach(async () => {
  await Promise.allSettled(contexts.map((jobs) => jobs.close()));
  contexts.length = 0;
});

/** A memory driver whose first `failures` connects fail, as a backend that is down. */
class FlakyDriver extends MemoryDriver {
  /** How many connects to refuse before one succeeds. */
  failures: number;
  /** How many connects were attempted. */
  attempts = 0;
  /** When the last successful connect resolved (`performance.now()`). */
  connectedAt: number | undefined;

  constructor(failures: number) {
    super();
    this.failures = failures;
  }

  override async connect(): Promise<void> {
    this.attempts++;
    await Bun.sleep(20);
    if (this.failures > 0) {
      this.failures--;
      throw new DriverError(
        "memory",
        "connect",
        new Error("connection refused"),
      );
    }
    await super.connect();
    this.connectedAt = performance.now();
  }
}

/** A context on `driver`, tracked for cleanup. */
function makeJobs(driver: MemoryDriver): BunJobs {
  const jobs = new BunJobs({
    namespace: testNamespace(),
    driver,
    logger: noopLogger,
  });
  contexts.push(jobs);
  return jobs;
}

/** Runs `body`, collecting every unhandled rejection meanwhile and for a moment after. */
async function unhandledDuring(body: () => Promise<void>): Promise<unknown[]> {
  const seen: unknown[] = [];
  const listener = (reason: unknown) => {
    seen.push(reason);
  };
  process.on("unhandledRejection", listener);
  try {
    await body();
    await Bun.sleep(50);
  } finally {
    process.off("unhandledRejection", listener);
  }
  return seen;
}

describe("BunJobs.start() and a backend it cannot reach", () => {
  it("rejects with the driver's error, and nothing is left unhandled", async () => {
    const driver = new FlakyDriver(1);
    const jobs = makeJobs(driver);
    jobs.define("x", async () => 1);
    let refused: unknown;
    const unhandled = await unhandledDuring(async () => {
      refused = await jobs.start().then(
        () => undefined,
        (error: unknown) => error,
      );
    });
    expect(refused).toBeInstanceOf(DriverError);
    expect((refused as DriverError).operation).toBe("connect");
    expect(unhandled).toEqual([]);
    // Nothing keeps running: closing does not wait on a dead worker.
    await jobs.close({ timeout: 1_000 });
  });

  it("a later start() tries again, and its worker runs the jobs", async () => {
    const driver = new FlakyDriver(1);
    const jobs = makeJobs(driver);
    const ran: number[] = [];
    jobs.define("x", async (job) => {
      ran.push(job.data as number);
    });
    await expect(jobs.start()).rejects.toBeInstanceOf(DriverError);
    const worker = await jobs.start();
    expect(driver.attempts).toBe(2);
    await jobs.now("x", 7);
    await waitFor(() => ran.length === 1);
    expect(ran).toEqual([7]);
    // The same worker on a third call: one consumer, as before.
    expect(await jobs.start()).toBe(worker);
  });

  it("resolves only once the worker has connected", async () => {
    const driver = new FlakyDriver(0);
    const jobs = makeJobs(driver);
    jobs.define("x", async () => 1);
    await jobs.start();
    const resolvedAt = performance.now();
    expect(driver.connectedAt).toBeDefined();
    expect(driver.connectedAt!).toBeLessThanOrEqual(resolvedAt);
  });
});
