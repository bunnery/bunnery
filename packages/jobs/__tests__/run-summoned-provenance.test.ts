import type { SummonedArgs } from "../lib/index";
import process from "node:process";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import {
  BunQueueWorker,
  MemoryDriver,
  runSummoned,
  SUMMON_ARGS,
  summonedFromArgs,
} from "../lib/index";
import { testNamespace } from "./helpers";

/**
 * `RunSummonedOptions.summon`: the provenance handed to `runSummoned` where
 * the summon arguments do not arrive on the process's command line (a Lambda
 * invoke's payload). This process's own `process.argv` names no summon, so
 * every case here reads only what it is given.
 */

const drivers: MemoryDriver[] = [];
afterEach(async () => {
  for (const driver of drivers.splice(0)) {
    await driver.close();
  }
});

/** The summon a payload carries, read with `summonedFromArgs(argv)`. */
function payload(
  id: string,
  ns: string,
  queues: string[],
  extra: string[] = [],
): SummonedArgs {
  const summon = summonedFromArgs([
    `${SUMMON_ARGS.id}=${id}`,
    `${SUMMON_ARGS.kind}=lambda`,
    `${SUMMON_ARGS.namespace}=${ns}`,
    ...queues.map((queue) => `${SUMMON_ARGS.queue}=${queue}`),
    ...extra,
  ]);
  if (summon === undefined) {
    throw new Error("the payload parsed to nothing");
  }
  return summon;
}

/** A worker on `queue`, given `summon`, not yet running. */
function worker(
  ns: string,
  queue: string,
  summon?: SummonedArgs,
): BunQueueWorker<unknown, unknown, never> {
  const driver = new MemoryDriver();
  drivers.push(driver);
  return new BunQueueWorker<unknown, unknown, never>(
    queue,
    () => Promise.resolve(),
    {
      namespace: ns,
      driver,
      logger: noopLogger,
      autorun: false,
      ...(summon === undefined ? {} : { summon }),
    },
  );
}

/** Fast idle settings (the queue is empty, so it is idle at once), and never exiting this process. */
const QUICK = { idleFor: 50, idleCheckInterval: 20, exit: false } as const;

describe("RunSummonedOptions.summon", () => {
  it("this process names no summon on its command line (the premise)", () => {
    expect(summonedFromArgs()).toBeUndefined();
  });

  it("takes the mode the payload requests, resolving in-invocation with no signal handler", async () => {
    const ns = testNamespace("provenance-mode");
    const summon = payload(
      "sm_provenance_mode",
      ns,
      ["emails"],
      [`${SUMMON_ARGS.mode}=in-invocation`],
    );
    const unit = worker(ns, "emails", summon);
    const before = process.listenerCount("SIGTERM");
    const exit = await runSummoned(unit, { ...QUICK, summon });

    expect(exit.reason).toBe("idle");
    expect(unit.summon?.resolvedMode).toBe("in-invocation");
    expect(process.listenerCount("SIGTERM")).toBe(before);
  });

  it("refuses a queue the payload names with no worker", async () => {
    const ns = testNamespace("provenance-queues");
    const summon = payload(
      "sm_provenance_queues",
      ns,
      ["emails", "thumbs"],
      [`${SUMMON_ARGS.mode}=in-invocation`],
    );

    await expect(
      runSummoned(worker(ns, "emails", summon), { ...QUICK, summon }),
    ).rejects.toThrow(
      "runSummoned: the summon arguments name a queue with no worker (thumbs): build one worker for each queue in summonedFromArgs().queues. A unit that serves fewer queues belongs to another summon group",
    );
  });

  it("warns, and still runs, for workers given a summon when runSummoned finds none", async () => {
    const ns = testNamespace("provenance-missing");
    const summon = payload("sm_provenance_missing", ns, ["emails"]);
    const { logger, events } = createTestLogger();
    const exit = await runSummoned(worker(ns, "emails", summon), {
      ...QUICK,
      mode: "in-invocation",
      logger,
    });

    expect(exit.reason).toBe("idle");
    expect(events.find((event) => event.level === "warn")?.message).toBe(
      "runSummoned found no summon arguments for workers given a summon attempt: it runs on its options alone. Pass runSummoned the summon you built the workers with",
    );
  });

  it("refuses workers given another attempt than runSummoned's", async () => {
    const ns = testNamespace("provenance-other");
    const built = payload("sm_provenance_built", ns, ["emails"]);
    const other = payload("sm_provenance_other", ns, ["emails"]);

    await expect(
      runSummoned(worker(ns, "emails", built), {
        ...QUICK,
        mode: "in-invocation",
        summon: other,
      }),
    ).rejects.toThrow(
      "runSummoned: the workers were given another summon attempt than runSummoned's: pass runSummoned the summon you built the workers with",
    );
  });

  it("refuses a summon that is not an object with an id", async () => {
    const ns = testNamespace("provenance-shape");

    await expect(
      runSummoned(worker(ns, "emails"), {
        ...QUICK,
        mode: "in-invocation",
        summon: { kind: "lambda" } as unknown as SummonedArgs,
      }),
    ).rejects.toThrow(
      "runSummoned: summon must be what summonedFromArgs() answered, an object with an id",
    );
  });

  it("an unsummoned worker with no summon still runs, as before", async () => {
    const ns = testNamespace("provenance-none");
    const exit = await runSummoned(worker(ns, "emails"), {
      ...QUICK,
      mode: "in-invocation",
    });

    expect(exit.reason).toBe("idle");
  });
});
