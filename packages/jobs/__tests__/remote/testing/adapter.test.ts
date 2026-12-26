/**
 * `defineRuntimeAdapter` and `runRuntimeAdapterConformance`, over a fake
 * platform shaped like a function-as-a-service HTTP event (base64 body,
 * header map, a result object): an adapter written by the kit's rules
 * passes every check; one that re-serialises the body, or that loses the
 * response headers, fails the check that names it (the negative controls).
 */
import { describe, expect, it } from "bun:test";
import {
  defineRuntimeAdapter,
  RUNTIME_ADAPTER_API,
} from "../../../lib/remote/adapter";
import { REMOTE_HEADERS } from "../../../lib/remote/constants";
import { signEnvelope } from "../../../lib/remote/signing";
import { runRuntimeAdapterConformance } from "../../../lib/remote/testing/adapter";
import { SECRET } from "../../helpers/remoteExecutor";

/** What the fake platform calls a handler with. */
interface FakeEvent {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
  isBase64Encoded: boolean;
}

/** What it expects back. */
interface FakeResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  isBase64Encoded: boolean;
}

/** The fake platform's per-invocation context. */
interface FakeContext {
  env: { region: string };
  waitUntil: (promise: Promise<unknown>) => void;
}

const ENV = { region: "test-1" };

/** How the fake platform builds an event from an HTTP request. */
async function invoke(request: Request): Promise<[FakeEvent, FakeContext]> {
  const bytes = new Uint8Array(await request.arrayBuffer());
  return [
    {
      method: request.method,
      url: request.url,
      headers: Object.fromEntries(request.headers),
      body: bytes.toBase64(),
      isBase64Encoded: true,
    },
    { env: ENV, waitUntil: () => {} },
  ];
}

/** How it turns a result into an HTTP response. */
function toResponse(result: FakeResult): Response {
  return new Response(
    result.isBase64Encoded ? Uint8Array.fromBase64(result.body) : result.body,
    { status: result.statusCode, headers: result.headers },
  );
}

/** A definition written by the kit's rules, with `change` applied. */
function fakeAdapter(
  change: Partial<
    Parameters<
      typeof defineRuntimeAdapter<
        [FakeEvent, FakeContext],
        FakeResult,
        FakeContext["env"]
      >
    >[0]
  > = {},
) {
  return defineRuntimeAdapter<
    [FakeEvent, FakeContext],
    FakeResult,
    FakeContext["env"]
  >({
    name: "@acme/fake-platform",
    version: "1.2.3",
    apiVersion: RUNTIME_ADAPTER_API,
    maxDurationMs: 60_000,
    maxBodyBytes: 262_144,
    env: (_event, context) => context.env,
    waitUntil: (promise, _event, context) => context.waitUntil(promise),
    toRequest: (event) =>
      new Request(event.url, {
        method: event.method,
        headers: event.headers,
        body:
          event.method === "GET" || event.method === "HEAD"
            ? undefined
            : event.isBase64Encoded
              ? Uint8Array.fromBase64(event.body)
              : event.body,
      }),
    fromResponse: async (response) => ({
      statusCode: response.status,
      headers: Object.fromEntries(response.headers),
      body: new Uint8Array(await response.arrayBuffer()).toBase64(),
      isBase64Encoded: true,
    }),
    ...change,
  });
}

const executorOptions = {
  secret: SECRET,
  name: "fake",
  maxBatch: 4,
  handlers: { echo: (job: { data: unknown }) => job.data },
};

/** Runs the kit over `handler`. */
function conform(
  handler: (event: FakeEvent, context: FakeContext) => Promise<FakeResult>,
) {
  return runRuntimeAdapterConformance({
    handler,
    invoke,
    toResponse,
    secret: SECRET,
    echoName: "echo",
    definition: {
      name: "@acme/fake-platform",
      version: "1.2.3",
      maxDurationMs: 60_000,
      maxBodyBytes: 262_144,
    },
  });
}

/** The checks that did not pass, with their status; a tier's checks, skipped for want of its option, are left out. */
function notPassed(report: Awaited<ReturnType<typeof conform>>) {
  return Object.fromEntries(
    report.checks
      .filter(
        (c) =>
          c.status !== "pass" &&
          !(c.status === "skip" && c.detail?.startsWith("needs the `")),
      )
      .map((c) => [c.id, c.status]),
  );
}

describe("defineRuntimeAdapter over a fake platform", () => {
  it("passes every executor check and the adapter's own", async () => {
    const report = await conform(fakeAdapter()(executorOptions));
    expect(notPassed(report), report.toMarkdown()).toEqual({});
    expect(report.subject).toBe("@acme/fake-platform@1.2.3");
    expect(report.checks.map((c) => c.id)).toContain(
      "adapter.handshake.identity",
    );
  });

  it("options as a function of the environment: one executor per environment object", async () => {
    const seen: unknown[] = [];
    const handler = fakeAdapter()((env) => {
      seen.push(env);
      return executorOptions;
    });
    const [event, context] = await invoke(
      new Request("https://adapter.test/jobs/healthz"),
    );
    await handler(event, context);
    await handler(event, context);
    await handler(event, { ...context, env: { region: "test-2" } });
    expect(seen).toEqual([ENV, { region: "test-2" }]);
    expect(notPassed(await conform(handler))).toEqual({});
  });

  it("options read from the environment one by one: secret and name from env", async () => {
    const reads: string[] = [];
    const handler = fakeAdapter()({
      ...executorOptions,
      secret: (env) => {
        reads.push(env.region);
        return SECRET;
      },
      name: (env) => `fake-${env.region}`,
    });
    expect(notPassed(await conform(handler))).toEqual({});
    // One executor for the one environment object every invocation shares.
    expect(reads).toEqual(["test-1"]);
  });

  it("the control: a secret read from env that differs from the worker's fails", async () => {
    const handler = fakeAdapter()({
      ...executorOptions,
      secret: () => "another-secret-0123456789abcdefghij",
    });
    expect(notPassed(await conform(handler))["executor.handshake.full"]).toBe(
      "fail",
    );
  });

  it("hands the platform the invocation's work through waitUntil", async () => {
    const kept: Promise<unknown>[] = [];
    const handler = fakeAdapter()(executorOptions);
    const [event] = await invoke(
      new Request("https://adapter.test/jobs/healthz"),
    );
    const result = await handler(event, {
      env: ENV,
      waitUntil: (promise) => kept.push(promise),
    });
    expect(kept).toHaveLength(1);
    expect(await kept[0]).toEqual(result);
  });

  it("advertises no more than the platform's ceilings, whatever the options ask", async () => {
    const handler = fakeAdapter()({
      ...executorOptions,
      maxDurationMs: 900_000,
      maxBodyBytes: 10_000_000,
    });
    expect(notPassed(await conform(handler))).toEqual({});
  });

  it("streaming: false advertises no progress stream and answers a stream request whole", async () => {
    const answer = async (
      handler: (event: FakeEvent, context: FakeContext) => Promise<FakeResult>,
      request: Request,
    ) => toResponse(await handler(...(await invoke(request))));
    const buffered = fakeAdapter({ streaming: false })(executorOptions);
    const streamed = fakeAdapter()(executorOptions);
    let handshakes = 0;
    const features = async (
      handler: (event: FakeEvent, context: FakeContext) => Promise<FakeResult>,
    ) => {
      // A fresh id each time: the same signature twice is a replay.
      const id = `hs_streaming_${(handshakes += 1)}`;
      const response = await answer(
        handler,
        new Request("https://fake.test/jobs", {
          headers: {
            [REMOTE_HEADERS.id]: id,
            [REMOTE_HEADERS.signature]: await signEnvelope(null, {
              direction: "request",
              secret: SECRET,
              id,
            }),
          },
        }),
      );
      return Object.keys(
        ((await response.json()) as { features: Record<string, string> })
          .features,
      );
    };
    const listed = await features(buffered);
    expect(listed).not.toContain("progress-stream");
    expect(listed).not.toContain("stream-resume");
    // The control: the same definition without the member streams.
    expect(await features(streamed)).toContain("progress-stream");
    const body = JSON.stringify({
      v: 1,
      op: "invoke",
      id: "inv_streaming_1",
      now: Date.now(),
      deadlineAt: Date.now() + 30_000,
      namespace: "n",
      queue: "q",
      worker: { id: "w", key: "n.q" },
      jobs: [
        {
          id: "j1",
          name: "echo",
          data: 1,
          attempt: 1,
          idempotencyKey: "n:q:j1:1",
          fence: "f:1",
          delivery: 1,
        },
      ],
    });
    const invokeWith = async () =>
      new Request("https://fake.test/jobs", {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          [REMOTE_HEADERS.protocol]: "1",
          [REMOTE_HEADERS.id]: "inv_streaming_1",
          [REMOTE_HEADERS.signature]: await signEnvelope(body, {
            direction: "request",
            secret: SECRET,
          }),
        },
      });
    const whole = await answer(buffered, await invokeWith());
    expect(whole.headers.get("content-type")).toStartWith("application/json");
    const live = await answer(
      fakeAdapter()({ ...executorOptions, nonces: undefined }),
      await invokeWith(),
    );
    expect(live.headers.get("content-type")).toStartWith("text/event-stream");
    await live.text();
    expect(() => fakeAdapter({ streaming: "no" as never })).toThrow(
      "streaming must be true or false",
    );
  });

  it("refuses a definition it cannot run", () => {
    expect(() => fakeAdapter({ name: "" })).toThrow("name must be");
    expect(() => fakeAdapter({ version: "1" })).toThrow(
      "version must be semver",
    );
    expect(() => fakeAdapter({ apiVersion: "1.0" })).toThrow(
      "upgrade @bunnery/jobs",
    );
    expect(() => fakeAdapter({ apiVersion: "0" })).toThrow('"major.minor"');
    expect(() => fakeAdapter({ maxDurationMs: 0 })).toThrow(
      "maxDurationMs must be a positive integer",
    );
    expect(() => fakeAdapter({ toRequest: undefined as never })).toThrow(
      "toRequest must be a function",
    );
  });

  it("an executor's unusable options are refused at the factory's call", () => {
    expect(() =>
      fakeAdapter()({ ...executorOptions, secret: "short" }),
    ).toThrow();
  });
});

describe("runRuntimeAdapterConformance's negative controls", () => {
  it("an adapter that parses and re-serialises the body fails raw-bytes", async () => {
    const handler = fakeAdapter({
      toRequest: (event) => {
        let body: string | undefined;
        if (event.method === "POST") {
          const text = new TextDecoder().decode(
            Uint8Array.fromBase64(event.body),
          );
          try {
            body = JSON.stringify(JSON.parse(text));
          } catch {
            body = text;
          }
        }
        return new Request(event.url, {
          method: event.method,
          headers: event.headers,
          body,
        });
      },
    })(executorOptions);
    const failed = notPassed(await conform(handler));
    expect(failed["executor.invoke.raw-bytes"]).toBe("fail");
    expect(failed["executor.invoke.completed"]).toBeUndefined();
  });

  it("an adapter that drops the response headers fails", async () => {
    const handler = fakeAdapter({
      fromResponse: async (response) => ({
        statusCode: response.status,
        headers: {},
        body: new Uint8Array(await response.arrayBuffer()).toBase64(),
        isBase64Encoded: true,
      }),
    })(executorOptions);
    const report = await conform(handler);
    expect(report.ok).toBe(false);
    expect(notPassed(report)["executor.handshake.full"]).toBe("fail");
  });

  it("an executor built without the adapter reports the wrong identity", async () => {
    const { createRemoteExecutor } = await import("../../../lib/remote");
    const executor = createRemoteExecutor(executorOptions);
    const handler = async (event: FakeEvent): Promise<FakeResult> => {
      const response = await executor(
        new Request(event.url, {
          method: event.method,
          headers: event.headers,
          body:
            event.method === "POST"
              ? Uint8Array.fromBase64(event.body)
              : undefined,
        }),
      );
      return {
        statusCode: response.status,
        headers: Object.fromEntries(response.headers),
        body: new Uint8Array(await response.arrayBuffer()).toBase64(),
        isBase64Encoded: true,
      };
    };
    const failed = notPassed(await conform(handler));
    expect(failed["adapter.handshake.identity"]).toBe("fail");
    expect(failed["adapter.handshake.ceilings"]).toBe("fail");
  });
});
