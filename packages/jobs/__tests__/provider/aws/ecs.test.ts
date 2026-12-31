import type {
  ProviderCallContext,
  SummonRequest,
} from "../../../lib/provider/index";
import type { FakeEcs } from "./fake-ecs";
import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { ProviderError } from "../../../lib/provider/index";
import { ecsRunTask } from "../../../lib/providers/aws";
import {
  assertConformance,
  runProviderConformance,
} from "../../../lib/provider/testing/index";
import {
  ecsFake,
  FAKE_CLUSTER,
  FAKE_CONTAINER,
  FAKE_CREDENTIALS,
  FAKE_REGION,
  FAKE_TASK_DEFINITION,
} from "./fake-ecs";

/**
 * `ecsRunTask` against a fake ECS (`fake-ecs.ts`, which checks every
 * request's SigV4 signature): the conformance kit, and what the kit cannot
 * know about ECS. No AWS account: the fake follows AWS's documentation.
 */

// The kit starts real worker processes.
setDefaultTimeout(120_000);

const fakes: FakeEcs[] = [];
afterEach(async () => {
  await Promise.all(
    fakes.splice(0).map(async (fake) => await fake.platform.close()),
  );
});

/** A fresh fake, closed after the test. */
async function fake(verify?: "signature" | "shape"): Promise<FakeEcs> {
  const made = await ecsFake({ verify });
  fakes.push(made);
  return made;
}

/** A config for the fake. */
function configFor(ecs: FakeEcs) {
  return {
    region: FAKE_REGION,
    cluster: FAKE_CLUSTER,
    taskDefinition: FAKE_TASK_DEFINITION,
    container: FAKE_CONTAINER,
    subnets: ["subnet-0fake"],
    securityGroups: ["sg-0fake"],
    credentials: { ...FAKE_CREDENTIALS },
    endpoint: ecs.platform.url,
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
    id: "sm_ecstest0000000000000000000",
    dedupeKey: "sm_ecstest0000000000000000000",
    count: 1,
    target: 1,
    demand: {} as SummonRequest["demand"],
    reason: "backlog",
    env: { REGION: "eu-west-1" },
    argv: [
      "--bun-jobs-summon-id=sm_ecstest0000000000000000000",
      "--bun-jobs-summon-queue=emails",
    ],
    maxLifetimeMs: null,
    ...overrides,
  } as SummonRequest;
}

describe("ecsRunTask", () => {
  it("passes the conformance kit", async () => {
    const ecs = await fake("shape");
    const config = configFor(ecs);
    const report = await runProviderConformance(ecsRunTask, {
      config,
      invalidConfigs: [
        { config: { ...config, region: "Europe West" }, path: "region" },
        { config: { ...config, subnets: [] }, path: "subnets" },
        { config: { ...config, stopTimeout: 300_000 }, path: "stopTimeout" },
        {
          config: { ...config, credentials: { accessKeyId: "AKIDX" } },
          path: "credentials",
        },
        {
          config: { ...config, endpoint: "ftp://ecs.example.com" },
          path: "endpoint",
        },
      ],
      platform: ecs.platform,
    });
    assertConformance(report);
    expect(report.checks.filter((check) => check.status === "warn")).toEqual(
      [],
    );
    expect(
      report.checks
        .filter((check) => check.status === "skip")
        .map((check) => check.id),
    ).toEqual([
      "summon.capabilities.scale-has-release",
      "summon.capabilities.wake-has-pool-size",
      // No limits.maxUnits on the fake: the at-capacity checks.
      "summon.capacity.version-gate",
      "summon.capacity.no-cost",
      "summon.scale.target-idempotent",
      "summon.scale.release-to-zero",
      // ECS stops a task only when told: maxLifetimeMs is the worker's own.
      "summon.lifetime.enforced",
      "summon.handoff.scale-down",
    ]);
    expect(
      report.checks.find((check) => check.id === "summon.handoff.released")
        ?.detail,
    ).toBe("by id");
  });

  it("sends a signed RunTask whose every part comes from the request", async () => {
    const ecs = await fake();
    const facet = ecsRunTask(configFor(ecs)).summon;
    const result = await facet.summon(request({ count: 2 }), context());
    expect(result.status).toBe("started");
    expect(result.status === "started" && result.handles).toHaveLength(2);
    const [body] = ecs.runTasks;
    expect(body).toEqual({
      cluster: FAKE_CLUSTER,
      taskDefinition: FAKE_TASK_DEFINITION,
      count: 2,
      clientToken: "sm_ecstest0000000000000000000",
      startedBy: "bun-jobs-summon",
      launchType: "FARGATE",
      networkConfiguration: {
        awsvpcConfiguration: {
          subnets: ["subnet-0fake"],
          securityGroups: ["sg-0fake"],
          assignPublicIp: "DISABLED",
        },
      },
      overrides: {
        containerOverrides: [
          {
            name: FAKE_CONTAINER,
            command: request().argv,
            environment: [{ name: "REGION", value: "eu-west-1" }],
          },
        ],
      },
    });
  });

  it("is refused by the fake when signed with another secret (the signature check's control)", async () => {
    const ecs = await fake();
    const facet = ecsRunTask({
      ...configFor(ecs),
      credentials: {
        accessKeyId: FAKE_CREDENTIALS.accessKeyId,
        secretAccessKey: "another-secret-not-a-key",
      },
    }).summon;
    const error = await facet
      .summon(request(), context())
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({
      kind: "auth",
      platformCode: "InvalidSignatureException",
      status: 400,
    });
    expect(ecs.runTasks).toEqual([]);
  });

  it("runs Spot and other capacity through a capacity provider, declaring the boundary each gives", async () => {
    const ecs = await fake();
    const spot = ecsRunTask({
      ...configFor(ecs),
      capacity: "FARGATE_SPOT",
      assignPublicIp: true,
    }).summon;
    expect(spot.capabilities.isolation).toEqual({
      boundary: "microvm",
      perJob: false,
      egress: "open",
    });
    await spot.summon(request(), context());
    expect(ecs.runTasks[0]).toMatchObject({
      capacityProviderStrategy: [
        { capacityProvider: "FARGATE_SPOT", weight: 1 },
      ],
      networkConfiguration: {
        awsvpcConfiguration: { assignPublicIp: "ENABLED" },
      },
    });
    expect(ecs.runTasks[0]).not.toHaveProperty("launchType");
    const ec2 = ecsRunTask({
      ...configFor(ecs),
      capacity: "ec2-workers",
    }).summon;
    expect(ec2.capabilities.isolation).toEqual({
      boundary: "container",
      perJob: false,
      egress: "open",
    });
    const fargate = ecsRunTask(configFor(ecs)).summon;
    expect(fargate.capabilities.isolation).toEqual({
      boundary: "microvm",
      perJob: false,
      egress: "open",
    });
  });

  it("declares RunTask's token, ECS's stop and its limits", async () => {
    const ecs = await fake();
    const { capabilities } = ecsRunTask({
      ...configFor(ecs),
      stopTimeout: 90_000,
    }).summon;
    expect(capabilities).toMatchObject({
      style: "launch",
      dedupe: {
        kind: "token",
        maxLength: 64,
        charset: "!-~",
        scope: "cluster",
        ttlMs: 86_400_000,
        strict: true,
      },
      passes: "argv",
      bootBudgetMs: 180_000,
      shutdown: { signal: "SIGTERM", graceMs: 90_000, graceMaxMs: 120_000 },
      maxCountPerCall: 10,
    });
  });

  it("answers a repeat deduped: the same tasks again from this process, or a ConflictException's", async () => {
    const ecs = await fake();
    const facet = ecsRunTask(configFor(ecs)).summon;
    const first = await facet.summon(request(), context());
    const again = await facet.summon(request(), context());
    expect(again).toEqual({
      status: "deduped",
      handles: first.status === "started" ? first.handles : [],
    });
    // Another parameter under the same token: ECS names the tasks it started.
    const changed = await facet.summon(
      request({ env: { REGION: "us-east-1" } }),
      context(),
    );
    expect(changed).toEqual({
      status: "deduped",
      handles: first.status === "started" ? first.handles : [],
    });
    // A facet that never sent the token (another process) cannot tell ECS's repeat from a start.
    const other = await ecsRunTask(configFor(ecs)).summon.summon(
      request(),
      context(),
    );
    expect(other.status).toBe("started");
    expect(await ecs.platform.units()).toHaveLength(1);
  });

  it("refuses overrides over RunTask's 8,192 characters, at preflight and per call, never cutting them", async () => {
    const ecs = await fake();
    const facet = ecsRunTask(configFor(ecs)).summon;
    const big = request({ env: { PAYLOAD: "x".repeat(8_200) } });
    let thrown: unknown;
    try {
      facet.preflight!(big);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ProviderError);
    expect((thrown as ProviderError).kind).toBe("misconfigured");
    expect((thrown as Error).message).toMatch(
      /^the task's overrides are \d+ characters, over RunTask's 8192: send fewer queues or less env$/,
    );
    await expect(facet.summon(big, context())).rejects.toMatchObject({
      kind: "misconfigured",
    });
    expect(ecs.runTasks).toEqual([]);
    // Just under: sent whole.
    const fits = request({ env: { PAYLOAD: "x".repeat(7_800) } });
    expect(() => facet.preflight!(fits)).not.toThrow();
    expect((await facet.summon(fits, context())).status).toBe("started");
  });

  it("maps ECS's answers: no capacity is unavailable, throttling waits, a missing cluster opens the circuit", async () => {
    const ecs = await fake();
    const facet = ecsRunTask(configFor(ecs)).summon;
    ecs.platform.inject("capacity-200", { times: 1 });
    expect(await facet.summon(request(), context())).toEqual({
      status: "unavailable",
      reason: "RESOURCE:MEMORY",
    });
    ecs.platform.inject("throttled", { times: 1 });
    await expect(facet.summon(request(), context())).rejects.toMatchObject({
      kind: "throttled",
      platformCode: "ThrottlingException",
      retryAfterMs: 2_000,
      message: "ECS answered 400 ThrottlingException",
    });
    const missing = ecsRunTask({ ...configFor(ecs), cluster: "gone" }).summon;
    await expect(missing.summon(request(), context())).rejects.toMatchObject({
      kind: "misconfigured",
      platformCode: "ClusterNotFoundException",
    });
  });

  it("reads a task's state and stops it", async () => {
    const ecs = await fake();
    const facet = ecsRunTask(configFor(ecs)).summon;
    const started = await facet.summon(request(), context());
    const handles = started.status === "started" ? started.handles : [];
    expect(await facet.status!(handles, context())).toEqual([
      { handle: handles[0]!, state: "pending" },
    ]);
    await facet.cancel!(handles, context());
    expect(await facet.status!(handles, context())).toEqual([
      {
        handle: handles[0]!,
        state: "exited",
        exitCode: 0,
        detail: "EssentialContainerExited",
      },
    ]);
    expect(
      await facet.status!(
        ["arn:aws:ecs:eu-west-1:000000000000:task/jobs/unknown"],
        context(),
      ),
    ).toEqual([
      {
        handle: "arn:aws:ecs:eu-west-1:000000000000:task/jobs/unknown",
        state: "unknown",
      },
    ]);
  });

  it("checks the cluster and the task definition from validate(), starting nothing", async () => {
    const ecs = await fake();
    expect(await ecsRunTask(configFor(ecs)).validate()).toEqual([
      { id: "credentials", status: "pass" },
      { id: "cluster", status: "pass", detail: FAKE_CLUSTER },
      { id: "task-definition", status: "pass", detail: FAKE_TASK_DEFINITION },
    ]);
    const checks = await ecsRunTask({
      ...configFor(ecs),
      cluster: "gone",
      container: "web",
    }).validate();
    expect(checks.map((check) => [check.id, check.status])).toEqual([
      ["credentials", "pass"],
      ["cluster", "fail"],
      ["task-definition", "fail"],
    ]);
    const refused = await ecsRunTask({
      ...configFor(ecs),
      credentials: {
        accessKeyId: FAKE_CREDENTIALS.accessKeyId,
        secretAccessKey: "another-secret-not-a-key",
      },
    }).validate();
    expect(refused).toEqual([
      {
        id: "credentials",
        status: "fail",
        detail: "ECS answered 400 InvalidSignatureException",
      },
    ]);
    expect(await ecs.platform.units()).toEqual([]);
  });

  it("describes itself without a secret", async () => {
    const ecs = await fake();
    const configured = ecsRunTask(configFor(ecs));
    expect(configured.provider).toMatchObject({
      name: "@bunnery/jobs:ecs",
      kind: "ecs",
    });
    expect(configured.describe()).toEqual({
      region: FAKE_REGION,
      cluster: FAKE_CLUSTER,
      taskDefinition: FAKE_TASK_DEFINITION,
      container: FAKE_CONTAINER,
      capacity: "FARGATE",
      signing: "fixed",
    });
    expect(JSON.stringify(configured.describe())).not.toContain(
      FAKE_CREDENTIALS.secretAccessKey,
    );
  });
});
