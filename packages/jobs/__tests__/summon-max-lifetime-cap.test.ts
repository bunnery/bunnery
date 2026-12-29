import type { SummonCapabilities, SummonRequest } from "../lib/provider/index";
import type { SummonControllerOptions } from "../lib/index";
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
import { BunQueue, createDriver, SummonController } from "../lib/index";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
} from "../lib/provider/index";
import { makeTmpDir, testNamespace, UNDER_LOAD_TIMEOUT } from "./helpers";

setDefaultTimeout(UNDER_LOAD_TIMEOUT);

/**
 * A summoner shaped like Lambda's: a platform that caps a unit's life below
 * the policy's default `maxLifetime` (an hour), at 15 minutes, and sends no
 * stop signal. Unset, the policy takes the cap; asked for above it, it is
 * refused. With no stop signal the unit is asked to run `"in-invocation"`.
 */

const dir = await makeTmpDir("bun-jobs-summon-lifetime-cap");
afterAll(dir.cleanup);

const perTest: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of perTest.splice(0)) {
    await cleanup().catch(() => {});
  }
});

const CAP_MS = 900_000;

const CAPABILITIES: SummonCapabilities = {
  style: "launch",
  dedupe: { kind: "none" },
  passes: "argv",
  bootBudgetMs: 20_000,
  shutdown: { signal: "none", graceMs: 0 },
  maxLifetimeMs: CAP_MS,
  enforcesLifetime: false,
  maxCountPerCall: 1,
};

/** A capped provider, recording each request. */
function capped() {
  const seen: SummonRequest[] = [];
  const configured = defineComputeProvider({
    name: "test-lifetime-cap",
    version: "1.0.0",
    kind: "capped",
    apiVersion: {
      core: COMPUTE_PROVIDER_API.core,
      summon: COMPUTE_PROVIDER_API.summon,
    },
    summon: () => ({
      capabilities: CAPABILITIES,
      summon: async (request) => {
        seen.push(request);
        return { status: "started", handles: ["unit-1"] };
      },
    }),
  })();
  return { seen, configured };
}

/** A controller on a file driver, with a job waiting, closed after the test. */
async function controllerWith(
  extra: Partial<SummonControllerOptions>,
  summoner: SummonControllerOptions["summoner"],
): Promise<SummonController> {
  const driver = createDriver({
    type: "file",
    root: join(dir.path, testNamespace("root")),
  });
  await driver.connect();
  const namespace = testNamespace("lifetime-cap");
  const queue = new BunQueue("work", { namespace, driver, logger: noopLogger });
  const controller = new SummonController({
    logger: noopLogger,
    triggers: { onAdd: false, events: false, poll: false },
    cooldown: 0,
    driver,
    namespace,
    queue: "work",
    summoner,
    ...extra,
  });
  perTest.push(async () => {
    await controller.close();
    await queue.close();
    await driver.purge(namespace);
    await driver.close();
  });
  await queue.add("job", {});
  return controller;
}

describe("maxLifetime under a platform's cap", () => {
  it("unset, it is the platform's cap, and the attempt asks for it", async () => {
    const { seen, configured } = capped();
    const controller = await controllerWith({}, configured);
    const result = await controller.check({ force: true });

    expect(result).toMatchObject({ action: "summoned", outcome: "started" });
    expect(seen[0]?.maxLifetimeMs).toBe(CAP_MS);
    expect(seen[0]?.argv).toContain(
      `--bun-jobs-summon-max-lifetime-ms=${CAP_MS}`,
    );
  });

  it("asked for above the cap, it is still refused", async () => {
    const { configured } = capped();

    await expect(
      controllerWith({ maxLifetime: 3_600_000 }, configured),
    ).rejects.toThrow(
      "maxLifetime is above the platform's own cap: the platform would kill the worker mid-job",
    );
  });

  it("asked for below the cap, it is what was asked", async () => {
    const { seen, configured } = capped();
    const controller = await controllerWith(
      { maxLifetime: 600_000 },
      configured,
    );
    await controller.check({ force: true });

    expect(seen[0]?.maxLifetimeMs).toBe(600_000);
  });
});

describe("a summoner with no stop signal", () => {
  it('asks the unit to run "in-invocation"', async () => {
    const { seen, configured } = capped();
    const controller = await controllerWith({}, configured);
    await controller.check({ force: true });

    expect(seen[0]?.argv).toContain("--bun-jobs-summon-mode=in-invocation");
  });
});
