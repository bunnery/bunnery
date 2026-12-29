import type {
  ProviderCallContext,
  SummonRequest,
} from "../../../lib/provider/index";
import type { FakeLambda } from "./fake-lambda";
import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { summonedFromArgs } from "../../../lib/index";
import { ProviderError } from "../../../lib/provider/index";
import { lambdaInvoke, SUMMON_PAYLOAD_KEY } from "../../../lib/providers/aws";
import {
  assertConformance,
  runProviderConformance,
} from "../../../lib/provider/testing/index";
import {
  FAKE_FUNCTION,
  FAKE_LAMBDA_CREDENTIALS,
  FAKE_LAMBDA_REGION,
  lambdaFake,
} from "./fake-lambda";

/**
 * `lambdaInvoke` against a fake of Lambda's REST API: the conformance kit,
 * the exact invoke, its refusals and its error mapping, and `validate()`.
 */

// The kit starts real worker processes.
setDefaultTimeout(120_000);

const fakes: FakeLambda[] = [];
afterEach(async () => {
  await Promise.all(
    fakes.splice(0).map(async (fake) => await fake.platform.close()),
  );
});

/** A fresh fake, closed after the test. */
async function fake(verify?: "signature" | "shape"): Promise<FakeLambda> {
  const made = await lambdaFake({ verify });
  fakes.push(made);
  return made;
}

/** A config for the fake. */
function configFor(lambda: FakeLambda) {
  return {
    region: FAKE_LAMBDA_REGION,
    functionName: FAKE_FUNCTION,
    credentials: { ...FAKE_LAMBDA_CREDENTIALS },
    endpoint: lambda.platform.url,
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
    id: "sm_lambdatest00000000000000000",
    dedupeKey: "sm_lambdatest00000000000000000",
    count: 1,
    target: 1,
    demand: {} as SummonRequest["demand"],
    reason: "demand",
    env: {},
    argv: [
      "--bun-jobs-summon-id=sm_lambdatest00000000000000000",
      "--bun-jobs-summon-kind=lambda",
      "--bun-jobs-summon-queue=emails",
    ],
    maxLifetimeMs: null,
    ...overrides,
  } as SummonRequest;
}

/** The provider's summon facet for `lambda`'s config. */
function facetFor(lambda: FakeLambda, extra: Record<string, unknown> = {}) {
  return lambdaInvoke({ ...configFor(lambda), ...extra }).summon;
}

describe("lambdaInvoke", () => {
  it("passes the conformance kit", async () => {
    const lambda = await fake("shape");
    const config = configFor(lambda);
    const report = await runProviderConformance(lambdaInvoke, {
      config,
      invalidConfigs: [
        { config: { ...config, region: "Europe West" }, path: "region" },
        {
          config: {
            ...config,
            functionName:
              "arn:aws:lambda:eu-west-1:000000000000:function:jobs-worker",
          },
          path: "functionName",
        },
        { config: { ...config, qualifier: "live/1" }, path: "qualifier" },
        { config: { ...config, bootBudget: 1_000_000 }, path: "bootBudget" },
        {
          config: { ...config, endpoint: "ftp://lambda.example.com" },
          path: "endpoint",
        },
      ],
      platform: lambda.platform,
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
      // No dedupe token: an asynchronous invoke takes none.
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
      // An asynchronous invocation cannot be described or stopped.
      "summon.status.knows-handles",
      "summon.status.cancel-stops-pending",
      "summon.lifetime.enforced",
      "summon.handoff.scale-down",
    ]);
  });

  it("sends a signed Event invoke whose payload carries the summon arguments", async () => {
    const lambda = await fake();
    const result = await facetFor(lambda, { qualifier: "live" }).summon(
      request(),
      context(),
    );

    expect(result).toEqual({ status: "started", handles: ["unit-1"] });
    expect(lambda.invocations).toEqual([
      {
        functionName: FAKE_FUNCTION,
        qualifier: "live",
        invocationType: "Event",
        payload: { [SUMMON_PAYLOAD_KEY]: { argv: request().argv } },
      },
    ]);
    // The handler's reading: the payload's argv is a command line.
    const payload = lambda.invocations[0]!.payload as {
      bunJobsSummon: { argv: string[] };
    };
    expect(summonedFromArgs(payload.bunJobsSummon.argv)).toMatchObject({
      id: "sm_lambdatest00000000000000000",
      kind: "lambda",
      queues: ["emails"],
    });
  });

  it("the signature check's control: another secret is refused", async () => {
    const lambda = await fake();
    const facet = lambdaInvoke({
      ...configFor(lambda),
      credentials: {
        ...FAKE_LAMBDA_CREDENTIALS,
        secretAccessKey: "another-secret-not-a-key",
      },
    }).summon;
    const error = await facet
      .summon(request(), context())
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({
      kind: "auth",
      platformCode: "InvalidSignatureException",
    });
  });

  it("declares a launch with no dedupe, one unit per call, in a microVM", async () => {
    const lambda = await fake();
    expect(facetFor(lambda).capabilities).toEqual({
      style: "launch",
      dedupe: { kind: "none" },
      passes: "argv",
      bootBudgetMs: 60_000,
      shutdown: { signal: "none", graceMs: 0 },
      maxLifetimeMs: 900_000,
      enforcesLifetime: false,
      maxCountPerCall: 1,
      isolation: { boundary: "microvm", perJob: false, egress: "open" },
    });
  });

  it("refuses a policy's env, at preflight and per call", async () => {
    const lambda = await fake();
    const facet = facetFor(lambda);
    const withEnv = request({ env: { REGION: "eu-west-1" } });
    const message =
      "a Lambda function's environment is its own configuration, not the invocation's: set the policy's env on the function instead";

    expect(() => facet.preflight?.(withEnv)).toThrow(message);
    const error = await facet
      .summon(withEnv, context())
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ kind: "misconfigured", message });
    expect(lambda.invocations).toHaveLength(0);
    expect(() => facet.preflight?.(request())).not.toThrow();
  });

  it("an inactive function is unavailable for 30 s, one being updated for 5 s", async () => {
    const lambda = await fake();
    const facet = facetFor(lambda);
    lambda.state = "Inactive";
    expect(await facet.summon(request(), context())).toEqual({
      status: "unavailable",
      reason: "the function is inactive, and Lambda is waking it",
      retryAfterMs: 30_000,
    });
    lambda.state = "Pending";
    expect(await facet.summon(request(), context())).toEqual({
      status: "unavailable",
      reason: "the function is being updated",
      retryAfterMs: 5_000,
    });
  });

  it("maps Lambda's errors to provider error kinds", async () => {
    const lambda = await fake();
    const missing = await lambdaInvoke({
      ...configFor(lambda),
      functionName: "no-such-function",
    })
      .summon.summon(request(), context())
      .catch((caught: unknown) => caught);
    expect(missing).toMatchObject({
      kind: "misconfigured",
      platformCode: "ResourceNotFoundException",
      message: "Lambda answered 404 ResourceNotFoundException",
    });

    lambda.platform.inject("throttled", { retryAfterMs: 3_000 });
    const throttled = await facetFor(lambda)
      .summon(request(), context())
      .catch((caught: unknown) => caught);
    expect(throttled).toMatchObject({
      kind: "throttled",
      platformCode: "TooManyRequestsException",
      retryAfterMs: 3_000,
    });
  });

  it("validate() checks the credentials, the function and its retries", async () => {
    const lambda = await fake();
    const provider = lambdaInvoke(configFor(lambda));
    expect(await provider.validate()).toEqual([
      { id: "credentials", status: "pass" },
      { id: "function", status: "pass", detail: FAKE_FUNCTION },
      { id: "async-retries", status: "pass", detail: "0" },
    ]);

    lambda.state = "Inactive";
    lambda.maximumRetryAttempts = undefined;
    expect(await provider.validate()).toEqual([
      { id: "credentials", status: "pass" },
      {
        id: "function",
        status: "warn",
        detail: `${FAKE_FUNCTION} is Inactive: the first summon wakes it, and is retried in 30 s`,
      },
      {
        id: "async-retries",
        status: "warn",
        detail:
          "Lambda retries a failed invocation 2 times: set the function's MaximumRetryAttempts to 0, or a retry starts a second unit",
      },
    ]);
    expect(lambda.invocations).toHaveLength(0);
  });

  it("describes its config without a secret", async () => {
    const lambda = await fake();
    const facts = JSON.stringify(lambdaInvoke(configFor(lambda)).describe());
    expect(facts).toContain(FAKE_FUNCTION);
    expect(facts).toContain("$LATEST");
    expect(facts).not.toContain(FAKE_LAMBDA_CREDENTIALS.secretAccessKey);
  });
});
