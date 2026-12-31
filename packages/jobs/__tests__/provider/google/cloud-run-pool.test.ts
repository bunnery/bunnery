import type {
  ProviderCallContext,
  SummonReleaseRequest,
  SummonRequest,
} from "../../../lib/provider/index";
import type { FakeCloudRunPool } from "./fake-cloud-run-pool";
import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { ProviderError } from "../../../lib/provider/index";
import {
  assertConformance,
  runProviderConformance,
} from "../../../lib/provider/testing/index";
import { cloudRunWorkerPool } from "../../../lib/providers/google";
import { FAKE_GOOGLE_TOKEN, FAKE_PROJECT, FAKE_REGION } from "./fake-cloud-run";
import {
  cloudRunPoolFake,
  FAKE_POOL,
  FAKE_POOL_CONTAINER,
  FAKE_POOL_NAME,
} from "./fake-cloud-run-pool";

/**
 * `cloudRunWorkerPool` against a fake of the Cloud Run Admin API's worker
 * pools (`fake-cloud-run-pool.ts`): sizing from the pool's own count, the
 * etag, the request guard, at-capacity, the release, the error table and
 * `validate()`. No Google account: the fake follows Google's documentation.
 */

// The kit starts real worker processes.
setDefaultTimeout(180_000);

const fakes: FakeCloudRunPool[] = [];
afterEach(async () => {
  await Promise.all(
    fakes.splice(0).map(async (fake) => await fake.platform.close()),
  );
});

/** The summon arguments a policy over `emails` in `app` deploys the pool with. */
const STATICS = [
  "--bun-jobs-summon-kind=cloud-run-pool",
  "--bun-jobs-summon-mode=until-stopped",
  "--bun-jobs-summon-namespace=app",
  "--bun-jobs-summon-queue=emails",
  "--bun-jobs-summon-max-lifetime-ms=3600000",
  "--bun-jobs-summon-grace-ms=10000",
];

/** The pool's deployed container args: the entry script, the statics, the lookup flag. */
const DEPLOYED = ["worker.ts", ...STATICS, "--bun-jobs-summon-lookup=1"];

/** A fresh fake, closed after the test. */
async function fake(
  options: Partial<Parameters<typeof cloudRunPoolFake>[0]> = {},
): Promise<FakeCloudRunPool> {
  const made = await cloudRunPoolFake({
    containers: [{ name: FAKE_POOL_CONTAINER, args: [...DEPLOYED] }],
    ...options,
  });
  fakes.push(made);
  return made;
}

/** A config for the fake: its token through a function source. */
function configFor(
  pool: FakeCloudRunPool,
  extra: Record<string, unknown> = {},
) {
  return {
    project: FAKE_PROJECT,
    region: FAKE_REGION,
    workerPool: FAKE_POOL,
    maxInstances: 5,
    credentials: () => FAKE_GOOGLE_TOKEN,
    endpoint: pool.platform.url,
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

/** A request as the controller builds one for the deployed policy. */
function request(overrides: Partial<SummonRequest> = {}): SummonRequest {
  return {
    namespace: "app",
    queue: "emails",
    id: "sm_cloudrunpool000000000000",
    dedupeKey: "sm_cloudrunpool000000000000",
    count: 1,
    target: 1,
    demand: {} as SummonRequest["demand"],
    reason: "backlog" as SummonRequest["reason"],
    env: {},
    argv: ["--bun-jobs-summon-id=sm_cloudrunpool000000000000", ...STATICS],
    maxLifetimeMs: 3_600_000,
    ...overrides,
  };
}

/** A release as the controller builds one. */
function release(
  overrides: Partial<SummonReleaseRequest> = {},
): SummonReleaseRequest {
  return { namespace: "app", queue: "emails", target: 0, ...overrides };
}

/** What a promise rejected with. */
async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return await promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe("cloudRunWorkerPool", () => {
  it("passes the conformance kit, both handoffs looked up", async () => {
    const pool = await fake({ maxUnits: 40 });
    const config = configFor(pool, { maxInstances: 40 });
    const report = await runProviderConformance(cloudRunWorkerPool, {
      config,
      invalidConfigs: [
        { config: { ...config, region: "Europe West 1" }, path: "region" },
        { config: { ...config, workerPool: "Jobs_Pool" }, path: "workerPool" },
        { config: { ...config, maxInstances: 0 }, path: "maxInstances" },
        {
          config: { ...config, endpoint: "ftp://run.example.com" },
          path: "endpoint",
        },
        { config: { ...config, bootBudget: 10 }, path: "bootBudget" },
      ],
      platform: pool.platform,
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
      "summon.capabilities.wake-has-pool-size",
      // No dedupe token: a count PATCH takes none; the etag guards it.
      "summon.capabilities.dedupe-charset",
      "summon.dedupe.token-is-key",
      "summon.dedupe.same-key-one-unit",
      "summon.concurrency.distinct-ids",
      "summon.concurrency.same-id-one-unit",
      // A pool's instances have no per-attempt handle to follow or cancel.
      "summon.status.knows-handles",
      "summon.status.cancel-stops-pending",
      "summon.lifetime.enforced",
      // The kit's token is a function: the key is covered by the job's test.
      "summon.secrets.no-leak",
      // Static arguments: the handoffs check the lookup instead.
      "summon.argv.round-trip",
    ]);
    const detail = (id: string) =>
      report.checks.find((check) => check.id === id)?.detail;
    expect(detail("summon.scale.target-idempotent")).toBe(
      "a lookup pool raises its own count by count on each call",
    );
    expect(detail("summon.handoff.released")).toBe(
      "by the id a restarted unit looked up",
    );
    expect(detail("summon.handoff.shared-unit")).toContain(
      "the release named both queues",
    );
  });

  it("raises the pool's own count by count, never from the request's target", async () => {
    const pool = await fake({ count: 2 });
    const facet = cloudRunWorkerPool(configFor(pool)).summon;
    // A target far below (or above) the pool's figure changes nothing.
    expect(
      await facet.summon(request({ count: 2, target: 1 }), context()),
    ).toEqual({ status: "started", handles: [FAKE_POOL] });
    expect(pool.count).toBe(4);
    expect(pool.patches).toEqual([
      { scaling: { manualInstanceCount: 4 }, etag: 'W/"fake-1"' },
    ]);
    expect(pool.calls).toEqual([
      `GET /v2/${FAKE_POOL_NAME}`,
      `PATCH /v2/${FAKE_POOL_NAME}?updateMask=scaling.manualInstanceCount`,
    ]);
    // Every new instance starts on the deployed arguments: no id.
    const units = await pool.platform.units();
    expect(units.map((unit) => unit.argv)).toEqual(
      Array.from({ length: 4 }, () => DEPLOYED),
    );
  });

  it("caps the count at maxInstances, then answers at-capacity for one boot budget", async () => {
    const pool = await fake({ count: 4 });
    const facet = cloudRunWorkerPool(
      configFor(pool, { bootBudget: 90_000 }),
    ).summon;
    await facet.summon(request({ count: 3 }), context());
    expect(pool.count).toBe(5);
    expect(await facet.summon(request(), context())).toEqual({
      status: "at-capacity",
      reason: "maxInstances",
      retryAfterMs: 90_000,
    });
    // At the ceiling nothing is sent but the read.
    expect(pool.patches).toHaveLength(1);
  });

  it("sends the etag, so a change made meanwhile is refused as transient", async () => {
    const pool = await fake({ count: 1 });
    const facet = cloudRunWorkerPool(configFor(pool)).summon;
    // A hand edit between the read and the PATCH: the token is fetched for
    // the PATCH once the read is answered, and edits the pool then.
    const config = configFor(pool, {
      credentials: () => {
        if (pool.calls.length === 1) pool.edit(3);
        return FAKE_GOOGLE_TOKEN;
      },
    });
    const error = await thrown(
      cloudRunWorkerPool(config).summon.summon(request(), context()),
    );
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({
      kind: "transient",
      platformCode: "ABORTED",
      message: `worker pool ${FAKE_POOL} changed while it was being scaled: the next check reads it again`,
    });
    expect(pool.count).toBe(3);
    // The next call reads again and raises from the new figure.
    await facet.summon(request(), context());
    expect(pool.count).toBe(4);
  });

  it("refuses a summon whose arguments are not the pool's, naming what differs", async () => {
    const pool = await fake();
    const facet = cloudRunWorkerPool(configFor(pool)).summon;
    const other = request({
      argv: [
        "--bun-jobs-summon-id=sm_cloudrunpool000000000000",
        ...STATICS.map((arg) =>
          arg === "--bun-jobs-summon-queue=emails"
            ? "--bun-jobs-summon-queue=images"
            : arg,
        ),
      ],
    });
    const error = await thrown(facet.summon(other, context()));
    expect(error).toMatchObject({
      kind: "misconfigured",
      message: `worker pool ${FAKE_POOL} was deployed with other summon arguments than this policy's (queue differs): redeploy it with summonStaticArgs()'s arguments`,
    });
    // A second queue the pool was not deployed for differs too.
    const more = request({
      argv: [...request().argv, "--bun-jobs-summon-queue=images"],
    });
    expect(await thrown(facet.summon(more, context()))).toMatchObject({
      kind: "misconfigured",
    });
    expect(pool.patches).toEqual([]);
  });

  it("refuses a pool deployed without the lookup flag, or with it on two containers", async () => {
    const none = await fake({
      containers: [
        { name: FAKE_POOL_CONTAINER, args: ["worker.ts", ...STATICS] },
      ],
    });
    expect(
      await thrown(
        cloudRunWorkerPool(configFor(none)).summon.summon(request(), context()),
      ),
    ).toMatchObject({
      kind: "misconfigured",
      message: `worker pool ${FAKE_POOL} has no container carrying --bun-jobs-summon-lookup: deploy it with summonStaticArgs()'s arguments`,
    });
    const two = await fake({
      containers: [
        { name: FAKE_POOL_CONTAINER, args: [...DEPLOYED] },
        { name: "sidecar", args: [...DEPLOYED] },
      ],
    });
    expect(
      await thrown(
        cloudRunWorkerPool(configFor(two)).summon.summon(request(), context()),
      ),
    ).toMatchObject({
      kind: "misconfigured",
      message: `worker pool ${FAKE_POOL} has several containers carrying --bun-jobs-summon-lookup: give it to the worker's container alone`,
    });
  });

  it("releases to zero, and only a release naming the pool's policy", async () => {
    const pool = await fake({ count: 3 });
    const facet = cloudRunWorkerPool(configFor(pool)).summon;
    expect(
      await thrown(facet.release!(release({ namespace: "other" }), context())),
    ).toMatchObject({
      kind: "misconfigured",
      message: expect.stringContaining("(namespace differs)"),
    });
    expect(
      await thrown(facet.release!(release({ group: "media" }), context())),
    ).toMatchObject({ message: expect.stringContaining("(group differs)") });
    expect(
      await thrown(
        facet.release!(release({ queues: ["emails", "images"] }), context()),
      ),
    ).toMatchObject({ message: expect.stringContaining("(queue differs)") });
    expect(pool.count).toBe(3);
    await facet.release!(release(), context());
    expect(pool.count).toBe(0);
    expect(
      (await pool.platform.units()).every((unit) => unit.state === "exited"),
    ).toBe(true);
    // At zero already: one read, no change.
    const before = pool.patches.length;
    await facet.release!(release(), context());
    expect(pool.patches).toHaveLength(before);
  });

  it("guards a shared unit's release by its group and its queues, in order", async () => {
    const statics = [
      "--bun-jobs-summon-kind=cloud-run-pool",
      "--bun-jobs-summon-mode=until-stopped",
      "--bun-jobs-summon-namespace=app",
      "--bun-jobs-summon-queue=emails",
      "--bun-jobs-summon-queue=images",
      "--bun-jobs-summon-group=media",
    ];
    const pool = await fake({
      count: 1,
      containers: [
        {
          name: FAKE_POOL_CONTAINER,
          args: [...statics, "--bun-jobs-summon-lookup"],
        },
      ],
    });
    const facet = cloudRunWorkerPool(configFor(pool)).summon;
    const shared = { group: "media", queues: ["emails", "images"] };
    expect(
      await thrown(
        facet.release!(
          release({ group: "media", queues: ["images", "emails"] }),
          context(),
        ),
      ),
    ).toMatchObject({ kind: "misconfigured" });
    await facet.release!(release(shared), context());
    expect(pool.count).toBe(0);
    // The bare lookup flag is read the same way, and the summon matches.
    await facet.summon(
      request({
        argv: ["--bun-jobs-summon-id=sm_cloudrunpool000000000000", ...statics],
      }),
      context(),
    );
    expect(pool.count).toBe(1);
  });

  it("maps Google's errors as the job provider does", async () => {
    const pool = await fake();
    const facet = cloudRunWorkerPool(configFor(pool)).summon;
    pool.platform.inject("auth");
    expect(await thrown(facet.summon(request(), context()))).toMatchObject({
      kind: "auth",
      platformCode: "PERMISSION_DENIED",
    });
    pool.platform.inject("misconfigured");
    expect(await thrown(facet.release!(release(), context()))).toMatchObject({
      kind: "misconfigured",
    });
    pool.platform.inject("transient");
    expect(await thrown(facet.summon(request(), context()))).toMatchObject({
      kind: "transient",
    });
  });

  it("validate() checks the token, the pool, its lookup container, its count and the permissions", async () => {
    const pool = await fake({ count: 2 });
    expect(await cloudRunWorkerPool(configFor(pool)).validate()).toEqual([
      { id: "credentials", status: "pass" },
      { id: "worker-pool", status: "pass", detail: FAKE_POOL_NAME },
      { id: "lookup", status: "pass" },
      { id: "instances", status: "pass", detail: "2 running" },
      { id: "permissions", status: "pass" },
    ]);
    expect(pool.patches).toEqual([]);
    const wrong = await fake({
      count: 7,
      containers: [{ name: FAKE_POOL_CONTAINER, args: ["worker.ts"] }],
      missingPermissions: ["run.workerpools.update"],
    });
    const checks = await cloudRunWorkerPool(configFor(wrong)).validate();
    expect(checks.slice(2)).toEqual([
      {
        id: "lookup",
        status: "fail",
        detail: `worker pool ${FAKE_POOL} has no container carrying --bun-jobs-summon-lookup: deploy it with summonStaticArgs()'s arguments`,
      },
      {
        id: "instances",
        status: "warn",
        detail:
          "the pool runs 7 instances, above maxInstances 5: no summon raises it until it is lower",
      },
      {
        id: "permissions",
        status: "fail",
        detail: "missing run.workerpools.update",
      },
    ]);
  });

  it("validate() reports a refused token and a missing pool", async () => {
    const pool = await fake();
    expect(
      await cloudRunWorkerPool(
        configFor(pool, { credentials: () => "a-wrong-token" }),
      ).validate(),
    ).toEqual([
      {
        id: "credentials",
        status: "fail",
        detail: "Cloud Run answered 401 UNAUTHENTICATED",
      },
    ]);
    const missing = await cloudRunWorkerPool(
      configFor(pool, { workerPool: "no-such-pool" }),
    ).validate();
    expect(missing[1]).toEqual({
      id: "worker-pool",
      status: "fail",
      detail: `no worker pool no-such-pool in ${FAKE_PROJECT}/${FAKE_REGION}`,
    });
  });

  it("requires maxInstances, from 1 to 1,000", () => {
    const base = {
      project: FAKE_PROJECT,
      region: FAKE_REGION,
      workerPool: FAKE_POOL,
    };
    expect(() => cloudRunWorkerPool(base as never)).toThrow(
      "maxInstances is required: the most instances the pool may run",
    );
    for (const maxInstances of [0, 1_001, 2.5]) {
      expect(() => cloudRunWorkerPool({ ...base, maxInstances })).toThrow(
        "maxInstances must be a whole number from 1 to 1000",
      );
    }
    expect(() =>
      cloudRunWorkerPool({ ...base, maxInstances: 2, workerPool: "Jobs_Pool" }),
    ).toThrow("workerPool must be");
  });

  it("declares scale, lookup, a microVM per instance and Cloud Run's fixed grace", () => {
    const provider = cloudRunWorkerPool({
      project: FAKE_PROJECT,
      region: FAKE_REGION,
      workerPool: FAKE_POOL,
      maxInstances: 8,
    });
    expect(provider.summon.capabilities).toMatchObject({
      style: "scale",
      dedupe: { kind: "none" },
      passes: "lookup",
      bootBudgetMs: 180_000,
      shutdown: { signal: "SIGTERM", graceMs: 10_000, graceMaxMs: 10_000 },
      maxLifetimeMs: null,
      enforcesLifetime: false,
      maxCountPerCall: 8,
      isolation: { boundary: "microvm", perJob: false, egress: "open" },
    });
    expect(provider.provider).toMatchObject({
      name: "@bunnery/jobs:cloud-run-pool",
      kind: "cloud-run-pool",
      displayName: "Google Cloud Run worker pools",
    });
    expect(provider.describe()).toEqual({
      project: FAKE_PROJECT,
      region: FAKE_REGION,
      workerPool: FAKE_POOL,
      maxInstances: "8",
      access: "default chain",
    });
  });
});
