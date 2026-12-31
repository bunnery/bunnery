import type {
  ProviderCallContext,
  SummonRequest,
} from "../../../lib/provider/index";
import type { FakeCloudRun } from "./fake-cloud-run";
import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { ProviderError } from "../../../lib/provider/index";
import {
  assertConformance,
  runProviderConformance,
} from "../../../lib/provider/testing/index";
import { cloudRunJob } from "../../../lib/providers/google";
import {
  cloudRunFake,
  FAKE_CONTAINER,
  FAKE_GOOGLE_TOKEN,
  FAKE_JOB,
  FAKE_JOB_NAME,
  FAKE_PROJECT,
  FAKE_REGION,
} from "./fake-cloud-run";

/**
 * `cloudRunJob` against a fake of the Cloud Run Admin API (`fake-cloud-run.ts`):
 * the conformance kit, the exact `jobs.run` body, following an execution,
 * cancelling it, the error table and `validate()`. No Google account: the
 * fake follows Google's documentation.
 */

// The kit starts real worker processes.
setDefaultTimeout(120_000);

/**
 * The PEM label of a PKCS #8 private key. The armour lines are built from it
 * at run time, so this file holds no key block: the key below is generated
 * for the run.
 */
const PEM_LABEL = "PRIVATE KEY";

/** `body` between the armour lines of a PKCS #8 key. */
function armour(body: string): string {
  return `-----BEGIN ${PEM_LABEL}-----\n${body}\n-----END ${PEM_LABEL}-----\n`;
}

const fakes: FakeCloudRun[] = [];
afterEach(async () => {
  await Promise.all(
    fakes.splice(0).map(async (fake) => await fake.platform.close()),
  );
});

/** A fresh fake, closed after the test. */
async function fake(
  options: Parameters<typeof cloudRunFake>[0] = {},
): Promise<FakeCloudRun> {
  const made = await cloudRunFake(options);
  fakes.push(made);
  return made;
}

/** A config for the fake: its token through a function source. */
function configFor(run: FakeCloudRun, extra: Record<string, unknown> = {}) {
  return {
    project: FAKE_PROJECT,
    region: FAKE_REGION,
    job: FAKE_JOB,
    credentials: () => FAKE_GOOGLE_TOKEN,
    endpoint: run.platform.url,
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
    id: "sm_cloudrun00000000000000000",
    dedupeKey: "sm_cloudrun00000000000000000",
    count: 1,
    target: 1,
    demand: {} as SummonRequest["demand"],
    reason: "backlog" as SummonRequest["reason"],
    env: { APP_ENV: "production" },
    argv: [
      "--bun-jobs-summon-id=sm_cloudrun00000000000000000",
      "--bun-jobs-summon-queue=emails",
    ],
    maxLifetimeMs: 3_600_000,
    ...overrides,
  };
}

describe("cloudRunJob", () => {
  it("passes the conformance kit", async () => {
    const run = await fake();
    const config = configFor(run);
    const report = await runProviderConformance(cloudRunJob, {
      config,
      invalidConfigs: [
        { config: { ...config, region: "Europe West 1" }, path: "region" },
        { config: { ...config, project: "P" }, path: "project" },
        { config: { ...config, job: "Jobs_Worker" }, path: "job" },
        { config: { ...config, container: "" }, path: "container" },
        {
          config: { ...config, credentials: { client_email: "x" } },
          path: "credentials",
        },
        {
          config: { ...config, endpoint: "ftp://run.example.com" },
          path: "endpoint",
        },
        { config: { ...config, bootBudget: 10 }, path: "bootBudget" },
      ],
      platform: run.platform,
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
      // No dedupe token: jobs.run takes none.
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
      // The kit's token is a function: a canary in a key's private_key
      // would not parse, so "signs with a service-account key" below covers
      // the key instead.
      "summon.secrets.no-leak",
      "summon.handoff.scale-down",
    ]);
    expect(
      report.checks.find((check) => check.id === "summon.handoff.released")
        ?.detail,
    ).toBe("by id");
  });

  it("runs the job with the request's arguments, env, task count and timeout", async () => {
    const run = await fake();
    const facet = cloudRunJob(configFor(run)).summon;
    const result = await facet.summon(
      request({ count: 3, maxLifetimeMs: 5_432_100 }),
      context(),
    );
    expect(result).toEqual({
      status: "started",
      handles: ["unit-1"],
    });
    expect(run.runs).toEqual([
      {
        args: [...request().argv],
        env: { APP_ENV: "production" },
        taskCount: 3,
        timeout: "5433s",
      },
    ]);
    expect(await run.platform.units()).toHaveLength(3);
    expect(run.calls).toEqual([`POST /v2/${FAKE_JOB_NAME}:run`]);
    expect(run.authorizations).toEqual([`Bearer ${FAKE_GOOGLE_TOKEN}`]);
  });

  it("names the container when one is configured", async () => {
    const run = await fake({ containers: ["sidecar", FAKE_CONTAINER] });
    const facet = cloudRunJob(
      configFor(run, { container: FAKE_CONTAINER }),
    ).summon;
    await facet.summon(request(), context());
    expect(run.runs[0]?.container).toBe(FAKE_CONTAINER);
  });

  it("follows an execution, and cancels it", async () => {
    const run = await fake();
    const facet = cloudRunJob(configFor(run)).summon;
    const result = await facet.summon(request({ count: 2 }), context());
    const handles = result.status === "started" ? result.handles : [];
    expect(await facet.status!(handles, context())).toEqual([
      { handle: handles[0], state: "pending" },
    ]);
    await facet.cancel!(handles, context());
    expect((await run.platform.units()).map((unit) => unit.state)).toEqual([
      "exited",
      "exited",
    ]);
    expect(await facet.status!(handles, context())).toEqual([
      { handle: handles[0], state: "failed", detail: "CANCELLED" },
    ]);
    // Cancelling a finished execution is no error.
    await facet.cancel!(handles, context());
    expect(await facet.status!(["unit-99"], context())).toEqual([
      {
        handle: "unit-99",
        state: "unknown",
      },
    ]);
  });

  it("follows the operation when the answer names no execution", async () => {
    const run = await fake({ namesExecution: false });
    const facet = cloudRunJob(configFor(run)).summon;
    const result = await facet.summon(request(), context());
    const handles = result.status === "started" ? result.handles : [];
    expect(handles).toEqual([
      `projects/${FAKE_PROJECT}/locations/${FAKE_REGION}/operations/op-00001`,
    ]);
    expect(await facet.status!(handles, context())).toEqual([
      { handle: handles[0], state: "pending" },
    ]);
  });

  it("answers an operation that already failed for capacity as unavailable", async () => {
    const run = await fake();
    run.platform.inject("capacity-200");
    const result = await cloudRunJob(configFor(run)).summon.summon(
      request(),
      context(),
    );
    expect(result).toEqual({
      status: "unavailable",
      reason: "RESOURCE_EXHAUSTED",
    });
  });

  it("tells a rate limit from a spent quota, and reads Google's wait", async () => {
    const run = await fake();
    const facet = cloudRunJob(configFor(run)).summon;
    run.platform.inject("throttled", { retryAfterMs: 7_000 });
    const throttled = await facet
      .summon(request(), context())
      .catch((error: unknown) => error);
    expect(throttled).toBeInstanceOf(ProviderError);
    expect(throttled).toMatchObject({
      kind: "throttled",
      platformCode: "RATE_LIMIT_EXCEEDED",
      retryAfterMs: 7_000,
      message: "Cloud Run answered 429 RATE_LIMIT_EXCEEDED",
    });
    run.platform.inject("quota");
    const quota = await facet
      .summon(request(), context())
      .catch((error: unknown) => error);
    expect(quota).toMatchObject({
      kind: "quota",
      platformCode: "RESOURCE_QUOTA_EXCEEDED",
    });
    run.platform.inject("auth");
    expect(
      await facet.summon(request(), context()).catch((error: unknown) => error),
    ).toMatchObject({ kind: "auth", platformCode: "PERMISSION_DENIED" });
  });

  it("validate() checks the token, the job, its container and the permissions", async () => {
    const run = await fake();
    const provider = cloudRunJob(configFor(run));
    expect(await provider.validate()).toEqual([
      { id: "credentials", status: "pass" },
      { id: "job", status: "pass", detail: FAKE_JOB_NAME },
      { id: "container", status: "pass" },
      { id: "permissions", status: "pass" },
    ]);
    expect(run.runs).toEqual([]);
  });

  it("validate() fails a wrong container, an unnamed one of several, and a missing permission", async () => {
    const two = await fake({
      containers: ["sidecar", FAKE_CONTAINER],
      missingPermissions: ["run.jobs.runWithOverrides"],
    });
    const unnamed = await cloudRunJob(configFor(two)).validate();
    expect(unnamed.find((check) => check.id === "container")).toEqual({
      id: "container",
      status: "fail",
      detail: `job ${FAKE_JOB} has 2 containers: name the worker's in container`,
    });
    expect(unnamed.find((check) => check.id === "permissions")).toEqual({
      id: "permissions",
      status: "fail",
      detail: "missing run.jobs.runWithOverrides",
    });
    const wrong = await cloudRunJob(
      configFor(two, { container: "web" }),
    ).validate();
    expect(wrong.find((check) => check.id === "container")?.status).toBe(
      "fail",
    );
  });

  it("validate() reports a refused token and a missing job", async () => {
    const run = await fake();
    expect(
      await cloudRunJob(
        configFor(run, { credentials: () => "a-wrong-token" }),
      ).validate(),
    ).toEqual([
      {
        id: "credentials",
        status: "fail",
        detail: "Cloud Run answered 401 UNAUTHENTICATED",
      },
    ]);
    const missing = await cloudRunJob(
      configFor(run, { job: "no-such-job" }),
    ).validate();
    expect(missing[1]).toEqual({
      id: "job",
      status: "fail",
      detail: `no job no-such-job in ${FAKE_PROJECT}/${FAKE_REGION}`,
    });
  });

  it("declares a microVM per instance, the 168-hour cap and Cloud Run's fixed grace", () => {
    const { capabilities } = cloudRunJob({
      project: FAKE_PROJECT,
      region: FAKE_REGION,
      job: FAKE_JOB,
    }).summon;
    expect(capabilities).toMatchObject({
      style: "launch",
      dedupe: { kind: "none" },
      passes: "argv",
      shutdown: { signal: "SIGTERM", graceMs: 10_000, graceMaxMs: 10_000 },
      maxLifetimeMs: 604_800_000,
      enforcesLifetime: true,
      maxCountPerCall: 10_000,
      isolation: { boundary: "microvm", perJob: false, egress: "open" },
    });
  });

  it("signs with a service-account key, which reaches no request", async () => {
    const run = await fake();
    const pair = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );
    const der = new Uint8Array(
      await crypto.subtle.exportKey("pkcs8", pair.privateKey),
    ).toBase64();
    const privateKey = armour(der.replace(/.{64}/g, "$&\n").trimEnd());
    const facet = cloudRunJob(
      configFor(run, {
        credentials: {
          client_email: "summoner@jobs-project.iam.gserviceaccount.com",
          private_key: privateKey,
          token_uri: `${run.platform.url}/token`,
        },
      }),
    ).summon;
    expect((await facet.summon(request(), context())).status).toBe("started");
    expect(run.tokenRequests).toHaveLength(1);
    const sent = [
      ...run.tokenRequests,
      ...run.authorizations,
      JSON.stringify(run.runs),
    ].join("\n");
    expect(sent).not.toContain(der.slice(0, 64));
    expect(sent).not.toContain(PEM_LABEL);
  });

  it("describes itself without the key", () => {
    const provider = cloudRunJob({
      project: FAKE_PROJECT,
      region: FAKE_REGION,
      job: FAKE_JOB,
      credentials: {
        client_email: "summoner@jobs-project.iam.gserviceaccount.com",
        private_key: armour("placeholder"),
      },
    });
    expect(provider.provider).toMatchObject({
      name: "@bunnery/jobs:cloud-run",
      kind: "cloud-run",
    });
    const facts = JSON.stringify(provider.describe());
    expect(facts).not.toContain(PEM_LABEL);
    expect(provider.describe()).toEqual({
      project: FAKE_PROJECT,
      region: FAKE_REGION,
      job: FAKE_JOB,
      access: "service-account key",
    });
  });
});
