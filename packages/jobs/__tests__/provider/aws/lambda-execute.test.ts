import type {
  ExecuteCallContext,
  ExecuteFacet,
} from "../../../lib/provider/index";
import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, ConfigError, MemoryDriver } from "../../../lib/index";
import {
  defineComputeProvider,
  ProviderError,
} from "../../../lib/provider/index";
import { runExecuteConformance } from "../../../lib/provider/testing/index";
import { lambdaExecute } from "../../../lib/providers/aws/lambda-execute";
import { createLambdaHandler } from "../../../lib/remote/adapters/lambda";
import { conformRemoteExecutor } from "../../../lib/remote/testing/conform";
import { testNamespace, waitFor } from "../../helpers";
import { SECRET } from "../../helpers/remoteExecutor";
import {
  INVOKE_CREDENTIALS,
  INVOKE_FUNCTION,
  INVOKE_REGION,
  invokeApi,
  invokeKitPlatform,
  lambdaError,
} from "./fake-lambda-invoke";

/** What each test starts, so `afterEach` ends it. */
const open: { close: () => Promise<void> }[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((one) => one.close()));
});

/** The executor's handlers, run by the real Lambda adapter. */
const handlers = {
  echo: (job: { data: unknown }) => job.data,
  resize: (job: { data: unknown }) => ({
    width: (job.data as { width: number }).width,
  }),
};

/** A fake Invoke API in front of `createLambdaHandler()`, closed after the test. */
function api() {
  const fake = invokeApi(
    createLambdaHandler({ secret: SECRET, maxBatch: 4, handlers }),
  );
  open.push(fake);
  return fake;
}

/** `lambdaExecute`'s config for a fake at `endpoint`. */
function config(endpoint: string, extra: Record<string, unknown> = {}) {
  return {
    region: INVOKE_REGION,
    functionName: INVOKE_FUNCTION,
    credentials: INVOKE_CREDENTIALS,
    endpoint,
    ...extra,
  };
}

/** The configured facet for a fake at `endpoint`. */
function facetOf(endpoint: string, extra: Record<string, unknown> = {}) {
  return lambdaExecute(config(endpoint, extra) as never)
    .execute as ExecuteFacet & {
    send: NonNullable<ExecuteFacet["send"]>;
  };
}

/** A call context, as the worker hands one to `send`. */
function callContext(url: string): ExecuteCallContext {
  return {
    kind: "job",
    op: "invoke",
    endpoint: { url },
    signal: AbortSignal.timeout(10_000),
    logger: noopLogger,
    fetch: globalThis.fetch,
    now: Date.now,
  };
}

/** The ProviderError a send threw. */
async function sendFails(
  facet: ReturnType<typeof facetOf>,
  url: string,
): Promise<ProviderError> {
  const request = new Request(url, { method: "POST", body: "{}" });
  try {
    await facet.send(request, callContext(url));
  } catch (error) {
    if (error instanceof ProviderError) return error;
    throw error;
  }
  throw new Error("the send did not fail");
}

describe("lambdaExecute", () => {
  it("passes the execute kit against Lambda's Invoke", async () => {
    const platform = invokeKitPlatform();
    open.push(platform);
    const report = await runExecuteConformance(lambdaExecute, {
      config: config(platform.url) as never,
      platform,
    });
    expect(
      report.checks.filter((check) => check.status === "fail").map((c) => c.id),
      report.toMarkdown(),
    ).toEqual([]);
    expect(report.ok).toBe(true);
    // Every call was a synchronous invoke.
    expect(
      new Set(platform.invocations.map((call) => call.invocationType)),
    ).toEqual(new Set(["RequestResponse"]));
  });

  it("the kit can fail it: a copy that claims more than Lambda's 15 minutes (the control)", async () => {
    const platform = invokeKitPlatform();
    open.push(platform);
    const overclaims = defineComputeProvider({
      ...lambdaExecute.definition,
      execute: (validated, setup) => {
        const facet = lambdaExecute.definition.execute!(validated, setup);
        return {
          ...facet,
          capabilities: { ...facet.capabilities, maxDurationMs: 3_600_000 },
        };
      },
    });
    const report = await runExecuteConformance(overclaims, {
      config: config(platform.url) as never,
      platform,
    });
    expect(report.ok).toBe(false);
    expect(
      report.checks.filter((check) => check.status === "fail").map((c) => c.id),
    ).toContain("execute.limits.declared");
  });

  it("carries the executor kit through Invoke to createLambdaHandler", async () => {
    const fake = api();
    const facet = facetOf(fake.url);
    const located = await facet.locate!(callContext(""));
    const report = await conformRemoteExecutor({
      url: located.url,
      secret: SECRET,
      echoName: "echo",
      fetch: (async (request: Request) =>
        await facet.send(request, callContext(located.url))) as never,
      skip: [
        // A synchronous invoke answers once: no progress stream.
        "http-stream.stream.answers",
        // Over what the transport carries, so a worker refuses it up front
        // and it never reaches the executor's own limit.
        "executor.limits.too-large",
      ],
    });
    expect(report.ok, report.toMarkdown()).toBe(true);
  });

  it("runs a remote worker's jobs end to end, on binding http", async () => {
    const fake = api();
    const jobs = new BunJobs({
      namespace: testNamespace("lambda-execute"),
      driver: new MemoryDriver(),
      logger: noopLogger,
    });
    open.push(jobs);
    const worker = jobs.remoteWorker(
      "media",
      {
        provider: lambdaExecute(
          config(fake.url, { qualifier: "live" }) as never,
        ),
        secret: SECRET,
      },
      { pollInterval: 5, maxBlock: 10 },
    );
    void worker.run();
    const job = await jobs.queue("media").add("resize", { width: 640 });
    await waitFor(
      async () =>
        (await jobs.queue("media").getJob(job.id))?.state === "completed",
      { timeout: 10_000 },
    );
    expect((await jobs.queue("media").getJob(job.id))?.returnValue).toEqual({
      width: 640,
    });
    expect(worker.target.remote?.binding).toBe("http");
    expect(worker.target.endpoint).toBe(`lambda:${INVOKE_FUNCTION}:live`);
    expect(fake.invocations.every((call) => call.qualifier === "live")).toBe(
      true,
    );
    // Each body travels as its exact bytes, base64.
    for (const { event } of fake.invocations) {
      expect(event.body === undefined || event.isBase64Encoded === true).toBe(
        true,
      );
    }
    await worker.close();
  });

  it("a function error is transient: whether the job ran is unknown", async () => {
    const fake = api();
    fake.override = () =>
      Response.json(
        { errorMessage: "Task timed out after 900.00 seconds" },
        { headers: { "x-amz-function-error": "Unhandled" } },
      );
    const facet = facetOf(fake.url);
    const error = await sendFails(facet, fake.url);
    expect(error.kind).toBe("transient");
    expect(error.message).toContain(`${INVOKE_FUNCTION} failed (Unhandled)`);
  });

  it("an answer that is not a payload format 2.0 result is misconfigured", async () => {
    const fake = api();
    fake.override = () => Response.json({ hello: "world" });
    const error = await sendFails(facetOf(fake.url), fake.url);
    expect(error.kind).toBe("misconfigured");
    expect(error.message).toContain("createLambdaHandler()");
  });

  it("maps Lambda's own failures to their kinds", async () => {
    const fake = api();
    const cases = [
      [429, "TooManyRequestsException", "throttled"],
      [403, "AccessDeniedException", "auth"],
      [404, "ResourceNotFoundException", "misconfigured"],
      [502, "ServiceException", "transient"],
      [429, "ServiceQuotaExceededException", "quota"],
    ] as const;
    for (const [status, type, kind] of cases) {
      fake.override = () => lambdaError(status, type);
      const error = await sendFails(facetOf(fake.url), fake.url);
      expect({ type, kind: error.kind, code: error.platformCode }).toEqual({
        type,
        kind,
        code: type,
      });
    }
  });

  it("sends a body of exactly maxMessageBytes, with a worker's headers", async () => {
    const fake = api();
    const facet = facetOf(fake.url);
    const headers = new Headers({ "content-type": "application/json" });
    for (let i = 0; i < 20; i++) {
      headers.set(`x-bun-jobs-test-${i}`, "h".repeat(200));
    }
    const request = new Request(fake.url, {
      method: "POST",
      headers,
      body: new Uint8Array(facet.capabilities.maxMessageBytes),
    });
    const answer = await facet.send(request, callContext(fake.url));
    // The executor refuses an unsigned body; what matters is that it got there.
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(fake.invocations).toHaveLength(1);
  });

  it("refuses a payload over a synchronous invoke's 6 MB before sending it", async () => {
    const fake = api();
    const facet = facetOf(fake.url);
    const request = new Request(fake.url, {
      method: "POST",
      body: new Uint8Array(4_800_000),
    });
    const error = await facet.send(request, callContext(fake.url)).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).kind).toBe("misconfigured");
    expect(fake.invocations).toHaveLength(0);
  });

  it("validate(): the credentials and the function", async () => {
    const fake = api();
    const good = await lambdaExecute(config(fake.url) as never).validate();
    expect(good.map((check) => [check.id, check.status])).toEqual([
      ["credentials", "pass"],
      ["function", "pass"],
      ["timeout", "pass"],
    ]);
    const missing = await lambdaExecute(
      config(fake.url, { functionName: "nope" }) as never,
    ).validate();
    expect(missing.find((check) => check.id === "function")?.status).toBe(
      "fail",
    );
    const wrongKey = await lambdaExecute(
      config(fake.url, {
        credentials: { ...INVOKE_CREDENTIALS, secretAccessKey: "wrong-key" },
      }) as never,
    ).validate();
    expect(wrongKey.map((check) => [check.id, check.status])).toEqual([
      ["credentials", "fail"],
    ]);
    fake.state = "Failed";
    const failed = await lambdaExecute(config(fake.url) as never).validate();
    expect(failed.find((check) => check.id === "function")?.status).toBe(
      "fail",
    );
  });

  it("describes itself without a secret", () => {
    const facts = lambdaExecute(
      config("http://127.0.0.1:1") as never,
    ).describe();
    expect(facts).toEqual({
      region: INVOKE_REGION,
      functionName: INVOKE_FUNCTION,
      qualifier: "$LATEST",
      signing: "fixed",
    });
    expect(JSON.stringify(facts)).not.toContain(
      INVOKE_CREDENTIALS.secretAccessKey,
    );
  });

  it("refuses an ARN, a bad qualifier, an unknown key and plain http off loopback", () => {
    const refused = (extra: Record<string, unknown>) => {
      try {
        lambdaExecute(config("https://lambda.example", extra) as never);
      } catch (error) {
        expect(error).toBeInstanceOf(ConfigError);
        return (error as Error).message;
      }
      return undefined;
    };
    expect(
      refused({
        functionName: "arn:aws:lambda:eu-west-1:123456789012:function:jobs",
      }),
    ).toContain("not its ARN");
    expect(refused({ qualifier: "live alias" })).toContain("qualifier");
    expect(refused({ timeout: 5 })).toContain("does not take timeout");
    expect(refused({ endpoint: "http://lambda.example" })).toContain(
      "loopback",
    );
    expect(refused({ endpoint: "http://127.0.0.1:9000" })).toBeUndefined();
    expect(refused({ endpoint: "http://[::1]:9000" })).toBeUndefined();
  });

  it("declares http, answered whole, with Lambda's limits", () => {
    const facet = facetOf("http://127.0.0.1:1");
    expect(facet.capabilities).toMatchObject({
      binding: "http",
      shape: "exchange",
      streaming: false,
      confidential: true,
      maxDurationMs: 900_000,
      maxMessageBytes: 4_706_304,
    });
  });
});
