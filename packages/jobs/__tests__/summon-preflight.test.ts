import type {
  SummonCapabilities,
  SummonFacet,
  SummonRequest,
} from "../lib/provider/index";
import type { SummonControllerOptions } from "../lib/index";
import { Buffer } from "node:buffer";
import { join } from "node:path";
import { noopLogger } from "@bunnery/common";
import {
  afterAll,
  afterEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import {
  BunQueue,
  ConfigError,
  createDriver,
  SummonController,
} from "../lib/index";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  toStandardSchema,
} from "../lib/provider/index";
import { makeTmpDir, testNamespace, UNDER_LOAD_TIMEOUT } from "./helpers";

setDefaultTimeout(UNDER_LOAD_TIMEOUT);

/**
 * `SummonFacet.preflight` (summon 0.3): the controller hands it the sample
 * request it builds when it binds the facet, whose arguments are as long as
 * every attempt's, and a throw refuses the policy with a `ConfigError`
 * before anything is summoned. One file backend: none of it depends on the
 * driver.
 */

const dir = await makeTmpDir("bun-jobs-summon-preflight");
afterAll(dir.cleanup);

const perTest: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of perTest.splice(0)) {
    await cleanup().catch(() => {});
  }
});

const CAPABILITIES: SummonCapabilities = {
  style: "launch",
  dedupe: {
    kind: "token",
    maxLength: 64,
    charset: "A-Za-z0-9_-",
    scope: "cluster",
    strict: true,
  },
  passes: "argv",
  bootBudgetMs: 20_000,
  shutdown: { signal: "SIGTERM", graceMs: 10_000 },
  maxLifetimeMs: null,
  enforcesLifetime: false,
};

let unique = 0;

/** A provider recording what `preflight` and `summon` were given; `refuse` makes `preflight` throw. */
function provider(options: {
  refuse?: string;
  preflight?: boolean;
  async?: boolean;
}) {
  const seen = {
    preflight: [] as Omit<SummonRequest, "demand" | "demands" | "reason">[],
    summon: [] as SummonRequest[],
  };
  const facet = (): SummonFacet => ({
    capabilities: CAPABILITIES,
    ...(options.preflight === false
      ? {}
      : {
          preflight: (
            request: Omit<SummonRequest, "demand" | "demands" | "reason">,
          ) => {
            seen.preflight.push(request);
            if (options.refuse !== undefined) throw new Error(options.refuse);
          },
        }),
    summon: async (request) => {
      seen.summon.push(request);
      return { status: "started", handles: ["unit-1"] };
    },
  });
  const configured = defineComputeProvider({
    name: `test-preflight-${++unique}`,
    version: "1.0.0",
    kind: "preflight",
    apiVersion: {
      core: COMPUTE_PROVIDER_API.core,
      summon: COMPUTE_PROVIDER_API.summon,
    },
    ...(options.async
      ? {
          config: toStandardSchema<{ region: string }>(async (input) => {
            await Bun.sleep(5);
            return { value: input as { region: string } };
          }),
        }
      : {}),
    summon: facet,
  });
  return { seen, configured };
}

/** A file driver, a namespace and a controller factory, closed after the test. */
async function setup() {
  const driver = createDriver({
    type: "file",
    root: join(dir.path, testNamespace("root")),
  });
  await driver.connect();
  const namespace = testNamespace("preflight");
  const owned: { close: () => Promise<unknown> }[] = [];
  perTest.push(async () => {
    for (const one of owned) await one.close().catch(() => {});
    await driver.purge(namespace);
    await driver.close();
  });
  return {
    controller: (summoner: SummonControllerOptions["summoner"]) => {
      const controller = new SummonController({
        logger: noopLogger,
        triggers: { onAdd: false, events: false, poll: false },
        cooldown: 0,
        backoff: { initial: 5, max: 5 },
        env: { REGION: "eu-west-1" },
        driver,
        namespace,
        queue: "work",
        summoner,
      });
      owned.unshift(controller);
      return controller;
    },
    add: async () => {
      const queue = new BunQueue("work", {
        namespace,
        driver,
        logger: noopLogger,
      });
      owned.push(queue);
      await queue.add("job", {});
    },
  };
}

/** The bytes a request's arguments take, one separator each. */
function argvBytes(request: Pick<SummonRequest, "argv">): number {
  return request.argv.reduce((sum, arg) => sum + Buffer.byteLength(arg) + 1, 0);
}

describe("SummonFacet.preflight", () => {
  it("is summon 0.3", () => {
    expect(COMPUTE_PROVIDER_API.summon).toBe("0.3");
  });

  it("gets a sample as long as a real attempt's, once, before anything is summoned", async () => {
    const { controller, add } = await setup();
    const { seen, configured } = provider({});
    const summon = controller(configured({}));
    expect(seen.preflight).toHaveLength(1);
    expect(seen.summon).toHaveLength(0);
    const [sample] = seen.preflight;
    expect(sample.env).toEqual({ REGION: "eu-west-1" });
    expect(sample.dedupeKey.length).toBeLessThanOrEqual(64);
    await add();
    expect(await summon.check()).toMatchObject({ outcome: "started" });
    const [real] = seen.summon;
    expect(real.id).not.toBe(sample.id);
    expect(argvBytes(sample)).toBe(argvBytes(real));
    expect(sample.argv.length).toBe(real.argv.length);
    // Binding happens once: a check does not run it again.
    expect(seen.preflight).toHaveLength(1);
  });

  it("refuses the policy with a ConfigError carrying the provider's message", async () => {
    const { controller } = await setup();
    const { seen, configured } = provider({
      refuse: "the task's overrides are 9000 characters, over 8192",
    });
    let thrown: unknown;
    try {
      controller(configured({}));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    expect((thrown as Error).message).toBe(
      "The summoner refused this policy: the task's overrides are 9000 characters, over 8192",
    );
    expect(seen.summon).toHaveLength(0);
  });

  it("with an asynchronous config, refuses at the first check, calling nothing", async () => {
    const { controller, add } = await setup();
    const { seen, configured } = provider({ refuse: "too long", async: true });
    const summon = controller(configured({ region: "eu-west-1" }));
    expect(seen.preflight).toHaveLength(0);
    await add();
    await expect(summon.check()).rejects.toThrow(
      "The summoner refused this policy: too long",
    );
    expect(seen.summon).toHaveLength(0);
  });

  it("is optional: a facet without it binds and summons", async () => {
    const { controller, add } = await setup();
    const { seen, configured } = provider({ preflight: false });
    const summon = controller(configured({}));
    await add();
    expect(await summon.check()).toMatchObject({ outcome: "started" });
    expect(seen.summon).toHaveLength(1);
  });
});
