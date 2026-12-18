import type {
  DriverConfig,
  JobsDriver,
  SummonControllerOptions,
  SummonEventPayload,
} from "../../lib/index";
import { join } from "node:path";
import { noopLogger } from "@bunnery/common";
import { afterAll, beforeAll } from "bun:test";
import { BunQueue, createDriver, SummonController } from "../../lib/index";
import { testNamespace } from "../helpers";

/**
 * What the shared-unit files that settle at an attempt's `until` share: a
 * controller for a group of three queues, and a unit
 * (`fixtures/summoned-unit.ts`) that runs a worker for each.
 */

/** The group's queues. */
export const SHARED_QUEUES = ["renders", "thumbs", "previews"];

/** The unit's script. */
export const SHARED_UNIT = join(
  import.meta.dir,
  "..",
  "fixtures",
  "summoned-unit.ts",
);

/**
 * The boot budget for an attempt the test waits on until its `until`. The
 * unit imports the package root and connects, about 260 ms on an idle
 * machine; with 16 busy threads beside the suite, a unit had not claimed its
 * places 8 s, and once 10 s, after the call, and its attempt came out `lost`.
 */
export const SLOW_BOOT_BUDGET_MS = 20_000;

/** Waits until `done()` holds, checking every 50 ms, for at most `ms`. */
async function waitUntil(
  done: () => boolean | Promise<boolean>,
  ms: number,
  what: string,
): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await done())) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await Bun.sleep(50);
  }
}

/** The helpers one backend's `describe` uses. */
export interface SharedUnitHarness {
  /** A namespace of this test's own, purged at the end. */
  fresh: (tag: string) => string;
  /** Adds `count` waiting jobs to each named queue. */
  seed: (namespace: string, counts: Record<string, number>) => Promise<void>;
  /** A shared-unit controller over the three queues, every check asked for. */
  shared: (
    namespace: string,
    extra: Partial<SummonControllerOptions> &
      Pick<SummonControllerOptions, "summoner">,
  ) => { controller: SummonController; events: SummonEventPayload[] };
  /**
   * Checks every 50 ms until `done()` holds, for at most `ms`. A timeout
   * names what each check answered, the events and the controller's state.
   */
  checkUntil: (
    controller: SummonController,
    events: readonly SummonEventPayload[],
    done: () => boolean,
    ms: number,
    what: string,
  ) => Promise<void>;
  /** Run when the backend's `describe` ends: a spawning summoner's `kill`. */
  kills: (() => Promise<void>)[];
}

/**
 * Registers a backend's driver and its cleanup on the enclosing `describe`,
 * and answers its helpers. Call it at the top of the `describe`.
 */
export function sharedUnitHarness(
  /** The backend's driver config. */
  config: DriverConfig,
  /** The backend's name, in each namespace. */
  name: string,
): SharedUnitHarness {
  let driver: JobsDriver;
  const namespaces: string[] = [];
  const controllers: SummonController[] = [];
  const kills: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    driver = createDriver(config);
    await driver.connect();
  });
  afterAll(async () => {
    await Promise.allSettled(controllers.map(async (one) => await one.close()));
    await Promise.allSettled(kills.map(async (kill) => await kill()));
    for (const namespace of namespaces) {
      await driver.purge(namespace).catch(() => {});
    }
    await driver.close();
  });

  return {
    kills,
    fresh: (tag) => {
      const namespace = testNamespace(`shared-${tag}-${name}`);
      namespaces.push(namespace);
      return namespace;
    },
    seed: async (namespace, counts) => {
      for (const [queueName, count] of Object.entries(counts)) {
        const queue = new BunQueue(queueName, {
          namespace,
          driver,
          logger: noopLogger,
        });
        for (let index = 0; index < count; index++) {
          await queue.add("a", {});
        }
        await queue.close();
      }
    },
    shared: (namespace, extra) => {
      const controller = new SummonController({
        driver,
        namespace,
        queues: SHARED_QUEUES,
        group: { name: "media", unit: "shared" },
        triggers: { onAdd: false, events: false, poll: false },
        cooldown: 0,
        backoff: { initial: 1, max: 1 },
        logger: noopLogger,
        ...extra,
      });
      controllers.push(controller);
      const events: SummonEventPayload[] = [];
      controller.on("summon", (event) => events.push(event));
      return { controller, events };
    },
    checkUntil: async (controller, events, done, ms, what) => {
      const answers: { answer: string; times: number; at: number }[] = [];
      const started = Date.now();
      try {
        await waitUntil(
          async () => {
            const result = await controller.check();
            const answer =
              result.action === "skipped"
                ? `skipped:${result.reason}`
                : result.action === "summoned"
                  ? `summoned:${result.outcome}`
                  : result.action;
            const last = answers.at(-1);
            if (last?.answer === answer) {
              last.times++;
            } else {
              answers.push({ answer, times: 1, at: Date.now() - started });
            }
            return done();
          },
          ms,
          what,
        );
      } catch (error) {
        const status = await controller.status().catch(() => undefined);
        throw new Error(
          `${(error as Error).message}; checks: ${answers
            .map((one) => `${one.answer}×${one.times}@${one.at}ms`)
            .join(", ")}; events: ${JSON.stringify(
            events.map(({ id, outcome, detail }) => ({ id, outcome, detail })),
          )}; status: ${JSON.stringify({
            failures: status?.failures,
            last: status?.last,
            pending: status?.pending,
            circuitOpenUntil: status?.circuitOpenUntil,
          })}`,
          { cause: error },
        );
      }
    },
  };
}
