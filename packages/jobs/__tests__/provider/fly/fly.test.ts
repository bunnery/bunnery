import type {
  ProviderCallContext,
  SummonRequest,
} from "../../../lib/provider/index";
import type { FakeFly } from "./fake-fly";
import process from "node:process";
import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { ProviderError } from "../../../lib/provider/index";
import {
  assertConformance,
  runProviderConformance,
} from "../../../lib/provider/testing/index";
import { flyMachines } from "../../../lib/providers/fly";
import { FAKE_APP, FAKE_FLY_TOKEN, flyFake, poolIds } from "./fake-fly";

/**
 * `flyMachines` against a fake of Fly's Machines API, in both modes: the
 * conformance kit, the exact calls, the lease that keeps two callers off one
 * Machine, the refusals and the error mapping, and `validate()`.
 */

// The kit starts real worker processes.
setDefaultTimeout(120_000);

const fakes: FakeFly[] = [];
afterEach(async () => {
  await Promise.all(
    fakes.splice(0).map(async (fake) => await fake.platform.close()),
  );
});

/** A fresh fake, closed after the test. */
async function fake(
  options: Parameters<typeof flyFake>[0] = {},
): Promise<FakeFly> {
  const made = await flyFake(options);
  fakes.push(made);
  return made;
}

/** A `"wake"` config over the fake's pool of `size`. */
function wakeConfig(fly: FakeFly, size = 4) {
  return {
    app: FAKE_APP,
    token: FAKE_FLY_TOKEN,
    machines: poolIds(size),
    endpoint: fly.platform.url,
  };
}

/** The worker's image and command, for `"create"` mode. */
const MACHINE = {
  image: "registry.fly.io/jobs-workers:latest",
  init: { cmd: ["bun", "worker.ts"] },
  env: { APP_ENV: "production" },
};

/** A `"create"` config for the fake. */
function createConfig(fly: FakeFly, extra: Record<string, unknown> = {}) {
  return {
    app: FAKE_APP,
    token: FAKE_FLY_TOKEN,
    mode: "create" as const,
    config: MACHINE,
    endpoint: fly.platform.url,
    ...extra,
  };
}

/** A call context over the real fetch, as the controller gives one. */
function context(): ProviderCallContext {
  return {
    signal: new AbortController().signal,
    logger: noopLogger,
    fetch,
    now: () => Date.now(),
  };
}

/** A request as the controller builds one. */
function request(overrides: Partial<SummonRequest> = {}): SummonRequest {
  return {
    namespace: "app",
    queue: "emails",
    id: "sm_flytest0000000000000000000",
    dedupeKey: "sm_flytest0000000000000000000",
    count: 1,
    target: 1,
    demand: {} as SummonRequest["demand"],
    reason: "demand",
    env: {},
    argv: [
      "--bun-jobs-summon-id=sm_flytest0000000000000000000",
      "--bun-jobs-summon-kind=fly",
      "--bun-jobs-summon-queue=emails",
    ],
    maxLifetimeMs: null,
    ...overrides,
  } as SummonRequest;
}

/** The ids of the checks a report skipped. */
function skipped(
  report: Awaited<ReturnType<typeof runProviderConformance>>,
): string[] {
  return report.checks
    .filter((check) => check.status === "skip")
    .map((check) => check.id);
}

/** What the kit skips in either mode: no dedupe token, no scale style, no fake limits (nor `maxUnits`). */
const NOT_A_TOKEN_OR_SCALE = [
  "summon.capabilities.dedupe-charset",
  "summon.capabilities.platform-limits",
  "summon.dedupe.token-is-key",
  "summon.dedupe.same-key-one-unit",
  "summon.concurrency.same-id-one-unit",
  "summon.capacity.version-gate",
  "summon.capacity.no-cost",
  "summon.scale.target-idempotent",
  "summon.scale.release-to-zero",
];

describe('flyMachines, "wake" mode', () => {
  it("passes the conformance kit", async () => {
    // Larger than the kit's 16 concurrent calls: its earlier checks leave
    // Machines started, and nothing stops them between its groups.
    const fly = await fake({ pool: 24, verify: "shape" });
    const config = wakeConfig(fly, 24);
    const report = await runProviderConformance(flyMachines, {
      config,
      invalidConfigs: [
        { config: { ...config, app: "Jobs Workers" }, path: "app" },
        { config: { ...config, machines: [] }, path: "machines" },
        {
          config: { ...config, machines: ["e78400000001", "e78400000001"] },
          path: "machines",
        },
        { config: { ...config, region: "ams" }, path: "region" },
        { config: { ...config, mode: "pool" }, path: "mode" },
        { config: { ...config, bootBudget: 10 }, path: "bootBudget" },
      ],
      platform: fly.platform,
    });
    assertConformance(report);
    expect(report.checks.filter((check) => check.status === "warn")).toEqual(
      [],
    );
    expect(skipped(report)).toEqual([
      "summon.capabilities.scale-has-release",
      ...NOT_A_TOKEN_OR_SCALE,
      // A pool Machine has no cancel(): its worker exits on idle.
      "summon.status.cancel-stops-pending",
      "summon.lifetime.enforced",
      // A pool Machine is given no summon arguments.
      "summon.argv.round-trip",
      "summon.handoff.scale-down",
      "summon.handoff.shared-unit",
    ]);
  });

  it("starts the first stopped Machine under a lease, and releases it", async () => {
    const fly = await fake();
    const result = await flyMachines(wakeConfig(fly)).summon.summon(
      request(),
      context(),
    );

    const first = poolIds(4)[0]!;
    expect(result).toEqual({ status: "started", handles: [first] });
    expect(fly.starts).toEqual([first]);
    expect(fly.leases).toEqual([first]);
    expect(fly.machines.get(first)?.lease).toBeUndefined();
    expect(fly.calls).toEqual([
      `GET /v1/apps/${FAKE_APP}/machines`,
      `POST /v1/apps/${FAKE_APP}/machines/${first}/lease`,
      `GET /v1/apps/${FAKE_APP}/machines/${first}`,
      `POST /v1/apps/${FAKE_APP}/machines/${first}/start`,
      `DELETE /v1/apps/${FAKE_APP}/machines/${first}/lease`,
    ]);
  });

  it("passes over a Machine another caller leased or started", async () => {
    const fly = await fake();
    const [one, two, three] = poolIds(4);
    fly.machines.get(one!)!.lease = {
      nonce: "held-by-another",
      expiresAt: Date.now() + 30_000,
    };
    fly.machines.get(two!)!.state = "started";
    const result = await flyMachines(wakeConfig(fly)).summon.summon(
      request(),
      context(),
    );

    expect(result).toEqual({ status: "started", handles: [three] });
  });

  it("starts as many Machines as concurrent calls, each once", async () => {
    const fly = await fake();
    const facet = flyMachines(wakeConfig(fly)).summon;
    const results = await Promise.all(
      Array.from(
        { length: 4 },
        async (_, index) =>
          await facet.summon(
            request({ id: `sm_flyconcurrent${index}000000000000` }),
            context(),
          ),
      ),
    );

    const handles = results.flatMap((one) =>
      one.status === "started" ? one.handles : [],
    );
    expect(new Set(handles).size).toBe(4);
    expect(fly.starts.toSorted()).toEqual(poolIds(4));
  });

  it("answers already-running with the pool up, and unavailable with none to start", async () => {
    const fly = await fake({ pool: 2 });
    const facet = flyMachines(wakeConfig(fly, 2)).summon;
    for (const machine of fly.machines.values()) machine.state = "started";

    expect(await facet.summon(request(), context())).toEqual({
      status: "already-running",
      handles: poolIds(2),
    });

    for (const machine of fly.machines.values()) machine.state = "destroyed";
    expect(await facet.summon(request(), context())).toEqual({
      status: "unavailable",
      reason: "no stopped Machine in the pool to start",
    });
  });

  it("refuses a policy env, at preflight and per call", async () => {
    const fly = await fake();
    const facet = flyMachines(wakeConfig(fly)).summon;
    const message =
      "a pool Machine's environment is fixed when it is created: set the policy's env on the Machines instead";

    expect(() =>
      facet.preflight!({ ...request(), env: { APP_ENV: "staging" } }),
    ).toThrow(message);
    const thrown = await facet
      .summon(request({ env: { APP_ENV: "staging" } }), context())
      .catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(ProviderError);
    expect(thrown).toMatchObject({ kind: "misconfigured", message });
    expect(fly.starts).toEqual([]);
  });

  it("declares a wake pool: no arguments, Fly's default stop, a microVM", () => {
    expect(
      flyMachines({ app: FAKE_APP, token: "x", machines: poolIds(3) }).summon
        .capabilities,
    ).toEqual({
      style: "wake",
      dedupe: { kind: "none" },
      passes: "none",
      bootBudgetMs: 60_000,
      shutdown: { signal: "SIGINT", graceMs: 5_000, graceMaxMs: 300_000 },
      maxLifetimeMs: null,
      enforcesLifetime: false,
      maxCountPerCall: 1,
      poolSize: 3,
      isolation: { boundary: "microvm", perJob: false, egress: "open" },
    });
  });

  it("validates the token, the pool and its services", async () => {
    const fly = await fake();
    const [one, two] = poolIds(4);
    fly.machines.delete(one!);
    fly.machines.get(two!)!.services = [{ internal_port: 8080 }];

    expect(await flyMachines(wakeConfig(fly)).validate()).toEqual([
      { id: "token", status: "pass" },
      {
        id: "machines",
        status: "fail",
        detail: `1 of the pool's 4 Machines are not in \`${FAKE_APP}\`: ${one}`,
      },
      {
        id: "services",
        status: "warn",
        detail: `${two} has services: Fly Proxy may stop a Machine with services under its worker; a worker Machine needs none`,
      },
    ]);
    expect(
      await flyMachines({
        ...wakeConfig(fly),
        token: "not-the-token",
      }).validate(),
    ).toEqual([
      { id: "token", status: "fail", detail: "Fly refused the token" },
    ]);
  });
});

describe('flyMachines, "create" mode', () => {
  it("passes the conformance kit", async () => {
    const fly = await fake({ verify: "shape" });
    const config = createConfig(fly);
    const report = await runProviderConformance(flyMachines, {
      config,
      invalidConfigs: [
        { config: { ...config, config: undefined }, path: "config" },
        {
          config: { ...config, config: { ...MACHINE, init: { cmd: [] } } },
          path: "config.init.cmd",
        },
        {
          config: { ...config, config: { ...MACHINE, image: "" } },
          path: "config.image",
        },
        {
          config: {
            ...config,
            config: { ...MACHINE, stop_config: { signal: "SIGKILL" } },
          },
          path: "config.stop_config.signal",
        },
        { config: { ...config, machines: poolIds(1) }, path: "machines" },
        { config: { ...config, region: "Amsterdam" }, path: "region" },
      ],
      platform: fly.platform,
    });
    assertConformance(report);
    expect(report.checks.filter((check) => check.status === "warn")).toEqual(
      [],
    );
    expect(skipped(report)).toEqual([
      "summon.capabilities.scale-has-release",
      "summon.capabilities.wake-has-pool-size",
      ...NOT_A_TOKEN_OR_SCALE,
      "summon.lifetime.enforced",
      "summon.handoff.scale-down",
    ]);
  });

  it("creates an auto_destroy Machine with the summon arguments after the worker's command", async () => {
    const fly = await fake();
    const result = await flyMachines(
      createConfig(fly, { region: "ams" }),
    ).summon.summon(request({ env: { QUEUE_HINT: "emails" } }), context());

    expect(result).toEqual({ status: "started", handles: ["unit-1"] });
    const created = fly.machines.get("unit-1")!;
    expect(created.region).toBe("ams");
    expect(created.config).toEqual({
      image: MACHINE.image,
      init: { cmd: ["bun", "worker.ts", ...request().argv] },
      env: { APP_ENV: "production", QUEUE_HINT: "emails" },
      auto_destroy: true,
    });
    const [unit] = await fly.platform.units();
    expect(unit?.argv).toEqual(request().argv);
  });

  it("reports status, and cancel stops a Machine, which destroys itself", async () => {
    const fly = await fake();
    const facet = flyMachines(createConfig(fly)).summon;
    await facet.summon(request(), context());

    expect(await facet.status!(["unit-1", "gone"], context())).toEqual([
      { handle: "unit-1", state: "running" },
      { handle: "gone", state: "unknown" },
    ]);
    await facet.cancel!(["unit-1"], context());
    expect(fly.machines.get("unit-1")?.state).toBe("destroyed");
    expect(await facet.status!(["unit-1"], context())).toEqual([
      { handle: "unit-1", state: "exited" },
    ]);
  });

  it("takes its stop signal and grace from config.stop_config", () => {
    const capabilities = flyMachines({
      app: FAKE_APP,
      token: "x",
      mode: "create",
      config: {
        ...MACHINE,
        stop_config: { signal: "SIGTERM", timeout: 30_000_000_000 },
      },
    }).summon.capabilities;

    expect(capabilities).toMatchObject({
      style: "launch",
      passes: "argv",
      shutdown: { signal: "SIGTERM", graceMs: 30_000, graceMaxMs: 300_000 },
    });
    expect(capabilities.poolSize).toBeUndefined();
  });

  it("is unavailable when Fly has no room, and maps refusals", async () => {
    const fly = await fake();
    const facet = flyMachines(createConfig(fly)).summon;

    fly.platform.inject("capacity-200");
    expect(await facet.summon(request(), context())).toEqual({
      status: "unavailable",
      reason: "Fly has no room for the Machine",
    });
    fly.platform.inject("throttled", { retryAfterMs: 3_000 });
    expect(
      await facet.summon(request(), context()).catch((error: unknown) => error),
    ).toMatchObject({
      kind: "throttled",
      message: "Fly answered 429",
      retryAfterMs: 3_000,
    });
    fly.platform.inject("quota");
    expect(
      await facet.summon(request(), context()).catch((error: unknown) => error),
    ).toMatchObject({ kind: "quota", message: "Fly answered 402" });
  });
});

describe("flyMachines' token", () => {
  it("defaults to FLY_API_TOKEN, read once, and is refused when neither is given", async () => {
    const fly = await fake();
    const before = process.env.FLY_API_TOKEN;
    try {
      process.env.FLY_API_TOKEN = FAKE_FLY_TOKEN;
      const { token: _token, ...config } = wakeConfig(fly);
      const configured = flyMachines(config);
      delete process.env.FLY_API_TOKEN;

      expect(configured.describe()).toEqual({
        app: FAKE_APP,
        mode: "wake",
        machines: "4",
        apiAccess: "FLY_API_TOKEN",
      });
      expect(await configured.summon.summon(request(), context())).toEqual({
        status: "started",
        handles: [poolIds(4)[0]],
      });
      expect(() => flyMachines(config)).toThrow(
        "token is required: pass it, or set FLY_API_TOKEN",
      );
    } finally {
      if (before === undefined) delete process.env.FLY_API_TOKEN;
      else process.env.FLY_API_TOKEN = before;
    }
  });

  it("is a secret: describe() names where it came from, never the token", () => {
    const facts = flyMachines({
      app: FAKE_APP,
      token: FAKE_FLY_TOKEN,
      mode: "create",
      config: MACHINE,
      region: "ams",
    }).describe();

    expect(facts).toEqual({
      app: FAKE_APP,
      mode: "create",
      region: "ams",
      apiAccess: "option",
    });
    expect(JSON.stringify(facts)).not.toContain(FAKE_FLY_TOKEN);
  });
});
