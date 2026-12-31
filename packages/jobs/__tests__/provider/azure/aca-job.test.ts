import type {
  ProviderCallContext,
  SummonRequest,
} from "../../../lib/provider/index";
import type { FakeAca } from "./fake-aca";
import { noopLogger } from "@bunnery/common";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import { ProviderError } from "../../../lib/provider/index";
import {
  assertConformance,
  runProviderConformance,
} from "../../../lib/provider/testing/index";
import { acaJob } from "../../../lib/providers/azure";
import {
  acaFake,
  entraFake,
  FAKE_AZURE_TOKEN,
  FAKE_CONTAINER,
  FAKE_JOB,
  FAKE_JOB_PATH,
  FAKE_RESOURCE_GROUP,
  FAKE_SUBSCRIPTION,
  FAKE_TENANT,
} from "./fake-aca";

/**
 * `acaJob` against a fake of ARM's Container Apps jobs API (`fake-aca.ts`):
 * the conformance kit, the exact `jobs/start` template, following an
 * execution and a 202, stopping it, the error table and `validate()`. No
 * Azure account: the fake follows Microsoft's documentation.
 */

// The kit starts real worker processes.
setDefaultTimeout(120_000);

/** A client secret for the fake's Entra endpoint. A test value, not a secret. */
const CLIENT_SECRET = "fake-client-secret-not-a-real-secret";

const fakes: FakeAca[] = [];
afterEach(async () => {
  await Promise.all(
    fakes.splice(0).map(async (fake) => await fake.platform.close()),
  );
});

// Entra ID is moved to each fake in turn by the variable the resolver
// reads, as for a sovereign cloud; put back after the file.
const authorityHost = process.env.AZURE_AUTHORITY_HOST;
beforeAll(() => {
  delete process.env.AZURE_AUTHORITY_HOST;
});
afterAll(() => {
  if (authorityHost === undefined) delete process.env.AZURE_AUTHORITY_HOST;
  else process.env.AZURE_AUTHORITY_HOST = authorityHost;
});

/** A fresh fake, closed after the test. */
async function fake(
  options: Parameters<typeof acaFake>[0] = {},
): Promise<FakeAca> {
  const made = await acaFake(options);
  fakes.push(made);
  return made;
}

/** A config for the fake: its token through a function source. */
function configFor(aca: FakeAca, extra: Record<string, unknown> = {}) {
  return {
    subscription: FAKE_SUBSCRIPTION,
    resourceGroup: FAKE_RESOURCE_GROUP,
    job: FAKE_JOB,
    credentials: () => FAKE_AZURE_TOKEN,
    endpoint: aca.platform.url,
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
    id: "sm_aca00000000000000000000000",
    dedupeKey: "sm_aca00000000000000000000000",
    count: 1,
    target: 1,
    demand: {} as SummonRequest["demand"],
    reason: "backlog" as SummonRequest["reason"],
    env: { APP_ENV: "production" },
    argv: [
      "--bun-jobs-summon-id=sm_aca00000000000000000000000",
      "--bun-jobs-summon-queue=emails",
    ],
    maxLifetimeMs: 1_200_000,
    ...overrides,
  };
}

describe("acaJob", () => {
  it("passes the conformance kit, with a client secret through Entra ID", async () => {
    const aca = await fake();
    const entra = entraFake();
    process.env.AZURE_AUTHORITY_HOST = entra.url;
    const config = configFor(aca, {
      credentials: {
        tenantId: FAKE_TENANT,
        clientId: "22222222-2222-4222-8222-222222222222",
        clientSecret: CLIENT_SECRET,
      },
    });
    const report = await runProviderConformance(acaJob, {
      config,
      invalidConfigs: [
        { config: { ...config, subscription: "jobs" }, path: "subscription" },
        {
          config: { ...config, resourceGroup: "jobs." },
          path: "resourceGroup",
        },
        { config: { ...config, job: "Jobs_Worker" }, path: "job" },
        { config: { ...config, container: "" }, path: "container" },
        {
          config: { ...config, credentials: { tenantId: "x" } },
          path: "credentials",
        },
        {
          config: { ...config, endpoint: "ftp://management.example.com" },
          path: "endpoint",
        },
        { config: { ...config, bootBudget: 10 }, path: "bootBudget" },
      ],
      platform: aca.platform,
    });
    delete process.env.AZURE_AUTHORITY_HOST;
    await entra.close();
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
      // No dedupe token: a start takes none.
      "summon.capabilities.dedupe-charset",
      "summon.capabilities.platform-limits",
      "summon.dedupe.token-is-key",
      "summon.dedupe.same-key-one-unit",
      "summon.concurrency.same-id-one-unit",
      // No limits.maxUnits on the fake: the at-capacity checks.
      "summon.capacity.version-gate",
      "summon.capacity.no-cost",
      "summon.scale.target-idempotent",
      "summon.scale.release-to-zero",
      // A start cannot set the job's replicaTimeout.
      "summon.lifetime.enforced",
      "summon.handoff.scale-down",
    ]);
    expect(
      report.checks.find((check) => check.id === "summon.secrets.no-leak")
        ?.status,
    ).toBe("pass");
    // The secret went to Entra ID alone.
    expect(entra.tokenRequests.length).toBeGreaterThan(0);
  });

  it("sends the job's template back with the request's arguments and env", async () => {
    const aca = await fake({
      containers: [
        { name: "sidecar", image: "jobsacr.azurecr.io/sidecar:1" },
        {
          name: FAKE_CONTAINER,
          image: "jobsacr.azurecr.io/worker:latest",
          args: ["--from-the-job"],
          env: [
            { name: "DATABASE_URL", secretRef: "database-url" },
            { name: "APP_ENV", value: "staging" },
          ],
          resources: { cpu: 0.5, memory: "1Gi" },
        },
      ],
      initContainers: [
        { name: "migrate", image: "jobsacr.azurecr.io/migrate:1" },
      ],
    });
    const facet = acaJob(configFor(aca, { container: FAKE_CONTAINER })).summon;
    const result = await facet.summon(request(), context());
    expect(result).toEqual({ status: "started", handles: ["unit-1"] });
    expect(aca.starts).toEqual([
      {
        containers: [
          { name: "sidecar", image: "jobsacr.azurecr.io/sidecar:1" },
          {
            name: FAKE_CONTAINER,
            image: "jobsacr.azurecr.io/worker:latest",
            args: ["--from-the-job", ...request().argv],
            // The job's secret reference is kept by name; the policy's
            // value replaces the job's own APP_ENV.
            env: [
              { name: "DATABASE_URL", secretRef: "database-url" },
              { name: "APP_ENV", value: "production" },
            ],
            resources: { cpu: 0.5, memory: "1Gi" },
          },
        ],
        initContainers: [
          { name: "migrate", image: "jobsacr.azurecr.io/migrate:1" },
        ],
      },
    ]);
    expect(aca.calls).toEqual([
      `GET ${FAKE_JOB_PATH}`,
      `POST ${FAKE_JOB_PATH}/start`,
    ]);
    expect(new Set(aca.apiVersions)).toEqual(new Set(["2026-07-01"]));
    expect(new Set(aca.authorizations)).toEqual(
      new Set([`Bearer ${FAKE_AZURE_TOKEN}`]),
    );
  });

  it("follows an execution, and stops it", async () => {
    const aca = await fake();
    const facet = acaJob(configFor(aca)).summon;
    const result = await facet.summon(request(), context());
    const handles = result.status === "started" ? result.handles : [];
    expect(await facet.status!(handles, context())).toEqual([
      { handle: "unit-1", state: "pending", detail: "Processing" },
    ]);
    await facet.cancel!(handles, context());
    expect((await aca.platform.units()).map((unit) => unit.state)).toEqual([
      "exited",
    ]);
    expect(await facet.status!(handles, context())).toEqual([
      { handle: "unit-1", state: "exited", detail: "Stopped" },
    ]);
    // An execution the platform no longer has is unknown, and stopping it
    // is no error.
    expect(await facet.status!(["unit-99"], context())).toEqual([
      { handle: "unit-99", state: "unknown" },
    ]);
    await facet.cancel!(["unit-99"], context());
  });

  it("follows a start accepted with 202 to its execution", async () => {
    const aca = await fake({ accepted: true });
    const facet = acaJob(configFor(aca)).summon;
    const result = await facet.summon(request(), context());
    const handles = result.status === "started" ? result.handles : [];
    expect(handles).toEqual([
      `/subscriptions/${FAKE_SUBSCRIPTION}/providers/Microsoft.App/locations/westeurope/containerappsjobOperationResults/op-00001?api-version=2026-07-01`,
    ]);
    expect(await facet.status!(handles, context())).toEqual([
      { handle: handles[0], state: "pending", detail: "Processing" },
    ]);
  });

  it("refuses a 202 whose Location is on another origin, since the token would go with it", async () => {
    const aca = await fake({
      accepted: true,
      location: "https://elsewhere.example.com/operations/op-1",
    });
    const error = await acaJob(configFor(aca))
      .summon.summon(request(), context())
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({
      kind: "transient",
      message:
        "Container Apps accepted the start but named no execution on its own origin",
    });
  });

  it("answers a start refused for room as unavailable", async () => {
    const aca = await fake();
    // The job's read and its start.
    aca.platform.inject("capacity-200", { times: 2 });
    expect(
      await acaJob(configFor(aca)).summon.summon(request(), context()),
    ).toEqual({
      status: "unavailable",
      reason: "ManagedEnvironmentInsufficientCapacity",
    });
  });

  it("reads ARM's code before its status, and its Retry-After", async () => {
    const aca = await fake();
    const facet = acaJob(configFor(aca)).summon;
    aca.platform.inject("throttled", { retryAfterMs: 7_000 });
    expect(
      await facet.summon(request(), context()).catch((error: unknown) => error),
    ).toMatchObject({
      kind: "throttled",
      platformCode: "TooManyRequests",
      retryAfterMs: 7_000,
      message: "Container Apps answered 429 TooManyRequests",
    });
    // A 409 that is a quota, not a conflict.
    aca.platform.inject("quota");
    expect(
      await facet.summon(request(), context()).catch((error: unknown) => error),
    ).toMatchObject({
      kind: "quota",
      platformCode: "QuotaExceeded",
      status: 409,
    });
    aca.platform.inject("auth");
    expect(
      await facet.summon(request(), context()).catch((error: unknown) => error),
    ).toMatchObject({ kind: "auth", platformCode: "AuthorizationFailed" });
  });

  it("refuses to start a job whose worker container it cannot tell", async () => {
    const aca = await fake({
      containers: [
        { name: "sidecar", image: "jobsacr.azurecr.io/sidecar:1" },
        { name: FAKE_CONTAINER, image: "jobsacr.azurecr.io/worker:latest" },
      ],
    });
    expect(
      await acaJob(configFor(aca))
        .summon.summon(request(), context())
        .catch((error: unknown) => error),
    ).toMatchObject({
      kind: "misconfigured",
      message: `job ${FAKE_JOB} has 2 containers: name the worker's in container`,
    });
    expect(aca.starts).toEqual([]);
  });

  it("validate() checks the token, the job, its trigger and its container", async () => {
    const aca = await fake();
    expect(await acaJob(configFor(aca)).validate()).toEqual([
      { id: "credentials", status: "pass" },
      { id: "job", status: "pass", detail: FAKE_JOB },
      { id: "trigger", status: "pass" },
      { id: "container", status: "pass" },
      {
        id: "replica-timeout",
        status: "pass",
        detail:
          "a replica may run 1800 s: keep the policy's maxLifetime under it",
      },
    ]);
    expect(aca.starts).toEqual([]);
    const scheduled = await fake({ triggerType: "Schedule" });
    expect(
      (await acaJob(configFor(scheduled)).validate()).find(
        (check) => check.id === "trigger",
      ),
    ).toEqual({
      id: "trigger",
      status: "warn",
      detail: `job ${FAKE_JOB} is triggered by Schedule, not Manual: it may also start on its own`,
    });
    expect(
      (await acaJob(configFor(aca, { container: "web" })).validate()).find(
        (check) => check.id === "container",
      ),
    ).toEqual({
      id: "container",
      status: "fail",
      detail: `job ${FAKE_JOB} has no container web`,
    });
  });

  it("validate() reports a refused token and a missing job", async () => {
    const aca = await fake();
    expect(
      await acaJob(
        configFor(aca, { credentials: () => "a-wrong-token" }),
      ).validate(),
    ).toEqual([
      {
        id: "credentials",
        status: "fail",
        detail: "Container Apps answered 401 InvalidAuthenticationToken",
      },
    ]);
    const missing = await acaJob(
      configFor(aca, { job: "no-such-job" }),
    ).validate();
    expect(missing[1]).toEqual({
      id: "job",
      status: "fail",
      detail: `no job no-such-job in resource group ${FAKE_RESOURCE_GROUP}`,
    });
  });

  it("declares a container per replica, one execution per start and Kubernetes' grace", () => {
    const { capabilities } = acaJob({
      subscription: FAKE_SUBSCRIPTION,
      resourceGroup: FAKE_RESOURCE_GROUP,
      job: FAKE_JOB,
    }).summon;
    expect(capabilities).toMatchObject({
      style: "launch",
      dedupe: { kind: "none" },
      passes: "argv",
      shutdown: { signal: "SIGTERM", graceMs: 30_000 },
      maxLifetimeMs: null,
      enforcesLifetime: false,
      maxCountPerCall: 1,
      isolation: { boundary: "container", perJob: false, egress: "open" },
    });
  });

  it("describes itself without the secret", () => {
    const provider = acaJob({
      subscription: FAKE_SUBSCRIPTION,
      resourceGroup: FAKE_RESOURCE_GROUP,
      job: FAKE_JOB,
      credentials: {
        tenantId: FAKE_TENANT,
        clientId: "22222222-2222-4222-8222-222222222222",
        clientSecret: CLIENT_SECRET,
      },
    });
    expect(provider.provider).toMatchObject({
      name: "@bunnery/jobs:aca",
      kind: "aca",
    });
    expect(JSON.stringify(provider.describe())).not.toContain(CLIENT_SECRET);
    expect(provider.describe()).toEqual({
      subscription: FAKE_SUBSCRIPTION,
      resourceGroup: FAKE_RESOURCE_GROUP,
      job: FAKE_JOB,
      access: "client secret",
    });
  });
});
