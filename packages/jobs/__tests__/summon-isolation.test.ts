import type {
  JobsDriver,
  SummonControllerOptions,
  SummonPolicy,
} from "../lib/index";
import type {
  SummonCapabilities,
  SummonFacet,
  SummonIsolation,
} from "../lib/provider/index";
import { join } from "node:path";
import { noopLogger } from "@bunnery/common";
import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { SummonStatusSchema } from "../lib/api/schemas/queues";
import { toSummonPolicyDto } from "../lib/api/serialize";
import {
  BunJobs,
  ConfigError,
  createDriver,
  SUMMON_POLICY_KEYS,
  SummonController,
} from "../lib/index";
import { defineComputeProvider, toStandardSchema } from "../lib/provider/index";
import type { KitRun } from "../lib/provider/testing/run";
import { capabilityChecks } from "../lib/provider/testing/checks";
import { localCompute } from "../lib/providers/local";
import {
  isolationShortfall,
  NO_ISOLATION,
  readIsolationRequirement,
} from "../lib/summon/isolation";
import { harness } from "./api/fixtures";
import { makeTmpDir, testNamespace } from "./helpers";

/**
 * `SummonCapabilities.isolation` and `SummonPolicy.requireIsolation`: the
 * ranks, the refusals at construction and at a late facet's adoption, what
 * the status and the management API's DTOs carry, and `localCompute`'s
 * declaration.
 */

const dir = await makeTmpDir("bun-jobs-summon-isolation");
afterAll(dir.cleanup);

const perTest: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of perTest.splice(0)) {
    await cleanup().catch(() => {});
  }
});

let unique = 0;

/** A fresh file driver, purged and closed after the test. */
async function freshDriver(): Promise<{
  driver: JobsDriver;
  namespace: string;
}> {
  const namespace = testNamespace("summon-isolation");
  const driver = createDriver({
    type: "file",
    root: join(dir.path, `root-${++unique}`),
  });
  await driver.connect();
  perTest.push(async () => {
    await driver.purge(namespace).catch(() => {});
    await driver.close();
  });
  return { driver, namespace };
}

const BASE: SummonCapabilities = {
  style: "launch",
  dedupe: { kind: "none" },
  passes: "argv",
  bootBudgetMs: 45_000,
  shutdown: { signal: "SIGTERM", graceMs: 10_000 },
  maxLifetimeMs: null,
  enforcesLifetime: false,
};

/** A provider declaring `isolation` (or none), its config validated at once or after `latch`. */
function provider(
  isolation: SummonIsolation | undefined,
  latch?: Promise<void>,
) {
  return defineComputeProvider({
    name: `test-isolation-${++unique}`,
    version: "1.0.0",
    kind: "isolated",
    apiVersion: { core: "0.1", summon: "0.1" },
    config: toStandardSchema<{ region: string }>((input) =>
      latch === undefined
        ? { value: input as { region: string } }
        : (async () => {
            await latch;
            return { value: input as { region: string } };
          })(),
    ),
    summon: (): SummonFacet => ({
      capabilities:
        isolation === undefined ? { ...BASE } : { ...BASE, isolation },
      summon: async () => ({ status: "started", handles: [] }),
    }),
  })({ region: "eu" });
}

/** A controller on a fresh backend, closed after the test. */
async function controller(
  policy: Partial<SummonControllerOptions> &
    Pick<SummonControllerOptions, "summoner">,
): Promise<SummonController> {
  const { driver, namespace } = await freshDriver();
  const built = new SummonController({
    queue: "work",
    logger: noopLogger,
    triggers: { onAdd: false, events: false, poll: false },
    ...policy,
    driver,
    namespace,
  });
  perTest.unshift(async () => await built.close());
  return built;
}

const GVISOR: SummonIsolation = {
  boundary: "gvisor",
  perJob: true,
  egress: "restricted",
};

describe("the ranks", () => {
  it("rank a boundary at least as strong as asked, microvm and vm as one", () => {
    const met = (boundary: SummonIsolation["boundary"], required: string) =>
      isolationShortfall(
        { boundary, perJob: false, egress: "open" },
        readIsolationRequirement(required as SummonIsolation["boundary"])!,
      ).length === 0;
    expect(met("none", "none")).toBe(true);
    expect(met("container", "none")).toBe(true);
    expect(met("gvisor", "container")).toBe(true);
    expect(met("microvm", "vm")).toBe(true);
    expect(met("vm", "microvm")).toBe(true);
    expect(met("vm", "gvisor")).toBe(true);
    // The controls: one rank short is refused.
    expect(met("none", "container")).toBe(false);
    expect(met("container", "gvisor")).toBe(false);
    expect(met("gvisor", "microvm")).toBe(false);
    expect(met("gvisor", "vm")).toBe(false);
  });

  it("asks perJob only when the requirement does, and egress at least as strict", () => {
    const shared = { boundary: "vm", perJob: false, egress: "open" } as const;
    expect(
      isolationShortfall(shared, readIsolationRequirement({ boundary: "vm" })!),
    ).toEqual([]);
    expect(
      isolationShortfall(
        shared,
        readIsolationRequirement({ boundary: "vm", perJob: true })!,
      ),
    ).toEqual(["a boundary per job (its jobs share one)"]);
    expect(
      isolationShortfall(
        GVISOR,
        readIsolationRequirement({ boundary: "gvisor", egress: "open" })!,
      ),
    ).toEqual([]);
    expect(
      isolationShortfall(
        GVISOR,
        readIsolationRequirement({ boundary: "gvisor", egress: "restricted" })!,
      ),
    ).toEqual([]);
    expect(
      isolationShortfall(
        GVISOR,
        readIsolationRequirement({ boundary: "gvisor", egress: "none" })!,
      ),
    ).toEqual(['egress "none" or stricter (it declares "restricted")']);
  });

  it("names every shortfall, in boundary, per-job, egress order", () => {
    expect(
      isolationShortfall(
        NO_ISOLATION,
        readIsolationRequirement({
          boundary: "microvm",
          perJob: true,
          egress: "none",
        })!,
      ),
    ).toEqual([
      'a "microvm" boundary (it declares "none")',
      "a boundary per job (its jobs share one)",
      'egress "none" or stricter (it declares "open")',
    ]);
  });

  it("counts a declared value it does not know as the weakest", () => {
    const typo = {
      boundary: "kata",
      perJob: "yes",
      egress: "some",
    } as unknown as SummonIsolation;
    expect(
      isolationShortfall(
        typo,
        readIsolationRequirement({
          boundary: "none",
          perJob: true,
          egress: "open",
        })!,
      ),
    ).toHaveLength(3);
  });

  it("refuses a requirement of the wrong shape, naming it", () => {
    const refused = (value: unknown) => {
      try {
        readIsolationRequirement(value as SummonPolicy["requireIsolation"]);
      } catch (error) {
        expect(error).toBeInstanceOf(ConfigError);
        return (error as Error).message;
      }
      return "accepted";
    };
    expect(refused("kata")).toContain("requireIsolation must be one of none");
    expect(refused(3)).toContain("requireIsolation must be one of");
    expect(refused(["vm"])).toContain("requireIsolation must be one of");
    expect(refused({ boundary: "kata" })).toBe(
      "requireIsolation.boundary must be one of none, container, gvisor, microvm, vm",
    );
    expect(refused({ boundary: "vm", perJob: "yes" })).toBe(
      "requireIsolation.perJob must be a boolean",
    );
    expect(refused({ boundary: "vm", egress: "closed" })).toBe(
      "requireIsolation.egress must be one of none, restricted, open",
    );
    expect(refused({ boundary: "vm", network: "none" })).toBe(
      'requireIsolation has an unknown key "network": it takes boundary, perJob and egress',
    );
    expect(refused(undefined)).toBe("accepted");
    expect(refused({ boundary: "vm" })).toBe("accepted");
  });
});

describe("requireIsolation on a controller", () => {
  it("runs when the summoner declares enough, and shows the requirement as given", async () => {
    const summon = await controller({
      summoner: provider(GVISOR),
      requireIsolation: { boundary: "container", perJob: true },
    });
    const status = await summon.status();
    expect(status.summoner?.readiness).toBe("ready");
    expect(status.summoner?.capabilities?.isolation).toEqual(GVISOR);
    expect(status.policy?.requireIsolation).toEqual({
      boundary: "container",
      perJob: true,
    });
    expect(status.policy?.explicit).toContain("requireIsolation");
    const bare = await controller({
      summoner: provider(GVISOR),
      requireIsolation: "gvisor",
    });
    expect((await bare.status()).policy?.requireIsolation).toBe("gvisor");
  });

  it("is a ConfigError at construction when the summoner declares less", async () => {
    const make =
      (
        isolation: SummonIsolation | undefined,
        requireIsolation: SummonPolicy["requireIsolation"],
      ) =>
      async () =>
        await controller({ summoner: provider(isolation), requireIsolation });
    expect(make(GVISOR, "microvm")).toThrow(
      'requireIsolation is not met: the summoner lacks a "microvm" boundary (it declares "gvisor")',
    );
    expect(make(undefined, "container")).toThrow(
      'requireIsolation is not met: the summoner declares no isolation, so it has none of a "container" boundary (it declares "none")',
    );
    expect(make(undefined, "container")).toThrow(ConfigError);
    // The control: what it declares, and nothing asked, both run.
    expect(make(GVISOR, "gvisor")).not.toThrow();
    expect(make(undefined, undefined)).not.toThrow();
    expect(make(undefined, "none")).not.toThrow();
  });

  it("keeps a copy: editing the caller's object afterwards changes nothing", async () => {
    const asked = { boundary: "container" as const, perJob: true };
    const summon = await controller({
      summoner: provider(GVISOR),
      requireIsolation: asked,
    });
    asked.boundary = "vm" as never;
    expect((await summon.status()).policy?.requireIsolation).toEqual({
      boundary: "container",
      perJob: true,
    });
  });

  it("refuses a late provider's facet at adoption: readiness failed, every check throwing", async () => {
    let open!: () => void;
    const latch = new Promise<void>((resolve) => {
      open = resolve;
    });
    const configured = provider(undefined, latch);
    const summon = await controller({
      summoner: configured,
      requireIsolation: "vm",
    });
    expect((await summon.status()).summoner?.readiness).toBe("pending");
    open();
    await configured.ready;
    const status = await summon.status();
    expect(status.summoner?.readiness).toBe("failed");
    await expect(summon.check()).rejects.toThrow(
      "requireIsolation is not met: the summoner declares no isolation",
    );
    await expect(summon.check()).rejects.toThrow(ConfigError);
  });
});

describe("what the management API carries", () => {
  it("serializes the requirement as given, and leaves it out when absent", async () => {
    const summon = await controller({
      summoner: provider(GVISOR),
      requireIsolation: { boundary: "gvisor", egress: "restricted" },
    });
    const status = await summon.status();
    const dto = toSummonPolicyDto(status.policy!);
    expect(dto.requireIsolation).toEqual({
      boundary: "gvisor",
      egress: "restricted",
    });
    const none = await controller({ summoner: provider(GVISOR) });
    expect(toSummonPolicyDto((await none.status()).policy!)).not.toHaveProperty(
      "requireIsolation",
    );
  });

  it("serves them through createJobsApi, valid against the route's schema", async () => {
    const { driver, namespace } = await freshDriver();
    const jobs = new BunJobs({
      namespace,
      driver,
      logger: noopLogger,
      summon: {
        work: {
          summoner: provider(GVISOR),
          requireIsolation: "container",
          triggers: { onAdd: false, events: false, poll: false },
        },
      },
    });
    perTest.unshift(async () => await jobs.close());
    const bare = new BunJobs({
      namespace: `${namespace}-bare`,
      driver,
      logger: noopLogger,
      summon: {
        work: {
          summoner: provider(undefined),
          triggers: { onAdd: false, events: false, poll: false },
        },
      },
    });
    perTest.unshift(async () => await bare.close());
    // A queue the API knows: one with a job.
    await jobs.queue("work").add("render", {});
    await bare.queue("work").add("render", {});
    // The harness validates every answer against its route's schema too.
    const response = await harness({ jobs }).call("GET", "/queues/work/summon");
    expect(response.status).toBe(200);
    const body = response.body as Record<string, unknown>;
    expect(body).toMatchObject({
      configured: true,
      summoner: { capabilities: { isolation: GVISOR } },
      policy: { requireIsolation: "container" },
    });
    const checked = await SummonStatusSchema["~standard"].validate(body);
    expect(checked.issues).toBeUndefined();
    // The control: a boundary this build does not know fails the schema.
    const wrong = structuredClone(body) as {
      policy: { requireIsolation: string };
    };
    wrong.policy.requireIsolation = "kata";
    expect(
      (await SummonStatusSchema["~standard"].validate(wrong)).issues,
    ).toBeDefined();
    // A summoner that declares nothing: no isolation on the wire, no requirement.
    const plain = (
      await harness({ jobs: bare }).call("GET", "/queues/work/summon")
    ).body as {
      summoner: { capabilities: object };
      policy: object;
    };
    expect(plain.summoner.capabilities).not.toHaveProperty("isolation");
    expect(plain.policy).not.toHaveProperty("requireIsolation");
  });

  it("lists a ready provider's declared isolation on GET /providers, and nothing otherwise", async () => {
    const declared = provider(GVISOR);
    const silent = provider(undefined);
    let open!: () => void;
    const latch = new Promise<void>((resolve) => {
      open = resolve;
    });
    const pending = provider(GVISOR, latch);
    const { driver, namespace } = await freshDriver();
    const jobs = new BunJobs({
      namespace,
      driver,
      logger: noopLogger,
      summon: Object.fromEntries(
        [declared, silent, pending].map((summoner, index) => [
          `q${index}`,
          { summoner, triggers: { onAdd: false, events: false, poll: false } },
        ]),
      ),
    });
    perTest.unshift(async () => await jobs.close());
    const h = harness({ jobs });
    /** The listed entry of `configured`, by its name. */
    const listed = async (configured: { provider: { name: string } }) => {
      const body = (await h.call("GET", "/providers")).body as {
        providers: { provider: { name: string }; readiness: string }[];
      };
      return body.providers.find(
        (entry) => entry.provider.name === configured.provider.name,
      );
    };
    expect(await listed(declared)).toMatchObject({ isolation: GVISOR });
    const quiet = await listed(silent);
    expect(quiet?.readiness).toBe("ready");
    expect(quiet).not.toHaveProperty("isolation");
    const before = await listed(pending);
    expect(before?.readiness).toBe("pending");
    expect(before).not.toHaveProperty("isolation");
    open();
    await pending.ready;
    expect(await listed(pending)).toMatchObject({ isolation: GVISOR });
  });

  it("lists requireIsolation among the policy keys, after servedBy", () => {
    const keys: readonly string[] = SUMMON_POLICY_KEYS;
    expect(keys.indexOf("requireIsolation")).toBe(keys.indexOf("servedBy") + 1);
  });
});

describe("localCompute", () => {
  it("declares no isolation: ordinary child processes, shared, open egress", () => {
    const configured = localCompute({ entry: "/w.ts" });
    expect(configured.summon.capabilities.isolation).toEqual({
      boundary: "none",
      perJob: false,
      egress: "open",
    });
  });
});

describe("the conformance kit", () => {
  /** What `summon.capabilities.well-formed` says of `capabilities`. */
  function wellFormed(capabilities: SummonCapabilities) {
    const results = new Map<string, { status: string; detail?: string }>();
    const run = {
      capabilities,
      facet: { capabilities, summon: async () => ({ status: "started" }) },
      set: (id: string, status: string, detail?: string) =>
        results.set(id, {
          status,
          ...(detail === undefined ? {} : { detail }),
        }),
    } as unknown as KitRun;
    capabilityChecks(run, undefined);
    return results.get("summon.capabilities.well-formed");
  }

  it("passes a declared isolation, and none declared", () => {
    expect(wellFormed({ ...BASE, isolation: GVISOR })?.status).toBe("pass");
    expect(wellFormed(BASE)?.status).toBe("pass");
  });

  it("fails a malformed isolation, naming what is wrong", () => {
    const bad = (isolation: unknown) =>
      wellFormed({ ...BASE, isolation } as unknown as SummonCapabilities);
    expect(bad("vm")).toEqual({
      status: "fail",
      detail: "isolation is not { boundary, perJob, egress }",
    });
    expect(bad({ ...GVISOR, boundary: "kata" })?.detail).toBe(
      'isolation.boundary is "kata"',
    );
    expect(bad({ ...GVISOR, perJob: 1 })?.detail).toBe(
      "isolation.perJob is not a boolean",
    );
    expect(bad({ boundary: "vm", perJob: true })?.detail).toBe(
      "isolation.egress is undefined",
    );
  });
});
