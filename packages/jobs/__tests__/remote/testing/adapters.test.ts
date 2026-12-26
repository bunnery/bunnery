/**
 * The first-party adapters pass the runtime adapter kit, each over a fake of
 * its platform written as the platform builds its arguments: Cloudflare's
 * `fetch(request, env, ctx)`, a Lambda payload format 2.0 event, an Azure
 * Functions v4 `HttpRequest`, and a plain fetch handler served by
 * `Bun.serve`.
 */
import type {
  AzureHttpRequest,
  AzureHttpResponseInit,
} from "../../../lib/remote/adapters/azure";
import type {
  LambdaHttpEvent,
  LambdaHttpResult,
} from "../../../lib/remote/adapters/lambda";
import { describe, expect, it } from "bun:test";
import { createAzureHandler } from "../../../lib/remote/adapters/azure";
import { createCloudflareHandler } from "../../../lib/remote/adapters/cloudflare";
import { createHttpHandler } from "../../../lib/remote/adapters/http";
import { createLambdaHandler } from "../../../lib/remote/adapters/lambda";
import { conformRemoteExecutor } from "../../../lib/remote/testing/conform";
import { runRuntimeAdapterConformance } from "../../../lib/remote/testing/adapter";
import { SECRET } from "../../helpers/remoteExecutor";

const handlers = { echo: (job: { data: unknown }) => job.data };

/** The checks that did not pass, with their status; a tier's checks, skipped for want of its option, are left out. */
function notPassed(report: {
  checks: readonly { id: string; status: string; detail?: string }[];
}) {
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

describe("createCloudflareHandler", () => {
  interface Env {
    BUN_JOBS_SECRET: string;
  }
  const env: Env = { BUN_JOBS_SECRET: SECRET };

  it("passes the kit, with the secret read from env", async () => {
    const kept: Promise<unknown>[] = [];
    const worker = createCloudflareHandler<Env>({
      secret: (e) => e.BUN_JOBS_SECRET,
      maxBatch: 4,
      handlers,
    });
    const report = await runRuntimeAdapterConformance({
      handler: worker.fetch,
      invoke: (request) =>
        [request, env, { waitUntil: (promise) => kept.push(promise) }] as const,
      toResponse: (response) => response,
      secret: SECRET,
      echoName: "echo",
      definition: {
        name: "@bunnery/jobs/adapters/cloudflare",
        version: "0.1.0",
      },
    });
    expect(notPassed(report), report.toMarkdown()).toEqual({});
    expect(kept.length).toBeGreaterThan(0);
  });

  it("a wrong secret in env fails the signed checks: the env is what is read", async () => {
    const worker = createCloudflareHandler<Env>({
      secret: (e) => e.BUN_JOBS_SECRET,
      handlers,
    });
    const report = await runRuntimeAdapterConformance({
      handler: worker.fetch,
      invoke: (request) =>
        [
          request,
          { BUN_JOBS_SECRET: "another-secret-0123456789abcdefghij" },
          { waitUntil: () => {} },
        ] as const,
      toResponse: (response) => response,
      secret: SECRET,
      echoName: "echo",
      definition: {
        name: "@bunnery/jobs/adapters/cloudflare",
        version: "0.1.0",
      },
    });
    expect(notPassed(report)["executor.handshake.full"]).toBe("fail");
  });
});

describe("createLambdaHandler", () => {
  /** How a Function URL builds a payload format 2.0 event, cookies split out and text bodies left as text. */
  async function toEvent(request: Request): Promise<[LambdaHttpEvent]> {
    const url = new URL(request.url);
    const headers: Record<string, string> = {};
    let cookies: string[] | undefined;
    for (const [name, value] of request.headers) {
      if (name === "cookie") {
        cookies = value.split("; ");
      } else {
        headers[name] = value;
      }
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    const text = (request.headers.get("content-type") ?? "").includes("json");
    return [
      {
        version: "2.0",
        rawPath: url.pathname,
        rawQueryString: url.search.slice(1),
        headers,
        ...(cookies === undefined ? {} : { cookies }),
        ...(bytes.byteLength === 0
          ? {}
          : text
            ? { body: new TextDecoder().decode(bytes), isBase64Encoded: false }
            : { body: bytes.toBase64(), isBase64Encoded: true }),
        requestContext: {
          domainName: url.host,
          http: { method: request.method },
        },
      },
    ];
  }
  const toResponse = (result: LambdaHttpResult) => {
    const headers = new Headers(result.headers);
    for (const cookie of result.cookies ?? []) {
      headers.append("set-cookie", cookie);
    }
    return new Response(Uint8Array.fromBase64(result.body), {
      status: result.statusCode,
      headers,
    });
  };

  it("passes the kit, and clamps the handshake to the platform's ceilings", async () => {
    const handler = createLambdaHandler({
      secret: SECRET,
      maxBatch: 4,
      maxDurationMs: 3_600_000,
      maxBodyBytes: 50_000_000,
      handlers,
    });
    const report = await runRuntimeAdapterConformance({
      handler,
      invoke: toEvent,
      toResponse,
      secret: SECRET,
      echoName: "echo",
      definition: {
        name: "@bunnery/jobs/adapters/lambda",
        version: "0.1.0",
        maxDurationMs: 900_000,
        maxBodyBytes: 4_718_592,
      },
      // A buffered Lambda answer cannot stream: the worker uses the http binding.
      skip: ["http-stream.stream.answers"],
    });
    // Only the streamed checks, skipped with the one the caller skipped.
    const skipped = notPassed(report);
    expect(
      Object.entries(skipped).filter(
        ([id, status]) => status !== "skip" || !id.startsWith("http-stream."),
      ),
      report.toMarkdown(),
    ).toEqual([]);
  });

  it("the control: an event whose text body is re-encoded fails raw-bytes", async () => {
    const handler = createLambdaHandler({ secret: SECRET, handlers });
    const report = await runRuntimeAdapterConformance({
      handler,
      invoke: async (request) => {
        const [event] = await toEvent(request);
        if (event.body !== undefined && event.isBase64Encoded === false) {
          try {
            return [
              { ...event, body: JSON.stringify(JSON.parse(event.body)) },
            ] as [LambdaHttpEvent];
          } catch {
            // Not JSON: as it is.
          }
        }
        return [event] as [LambdaHttpEvent];
      },
      toResponse,
      secret: SECRET,
      echoName: "echo",
      definition: { name: "@bunnery/jobs/adapters/lambda", version: "0.1.0" },
      skip: ["http-stream.stream.answers"],
    });
    expect(notPassed(report)["executor.invoke.raw-bytes"]).toBe("fail");
  });
});

describe("createAzureHandler", () => {
  /**
   * How the v4 host hands over a request: its own `HttpRequest`, whose
   * headers iterate as pairs and whose body is read with `arrayBuffer()`.
   * `rewrite` stands in for a host that parses and re-serialises the body.
   */
  function toAzure(
    request: Request,
    rewrite?: (text: string) => string,
  ): [AzureHttpRequest] {
    return [
      {
        method: request.method,
        url: request.url,
        headers: [...request.headers],
        arrayBuffer: async () => {
          const bytes = await request.arrayBuffer();
          if (rewrite === undefined || bytes.byteLength === 0) return bytes;
          try {
            return new TextEncoder().encode(
              rewrite(new TextDecoder().decode(bytes)),
            ).buffer as ArrayBuffer;
          } catch {
            return bytes;
          }
        },
      },
    ];
  }
  /** How the host sends an `HttpResponseInit` back: bytes or a stream. */
  const toResponse = (init: AzureHttpResponseInit) =>
    new Response(init.body, { status: init.status, headers: init.headers });
  const definition = {
    name: "@bunnery/jobs/adapters/azure",
    version: "0.1.0",
    maxDurationMs: 225_000,
  };

  it("passes the kit buffered, and clamps the handshake below the 230 s front-end cut", async () => {
    const handler = createAzureHandler({
      secret: SECRET,
      maxBatch: 4,
      maxDurationMs: 600_000,
      handlers,
    });
    const report = await runRuntimeAdapterConformance({
      handler,
      invoke: (request) => toAzure(request),
      toResponse,
      secret: SECRET,
      echoName: "echo",
      definition,
      skip: ["http-stream.stream.answers"],
    });
    expect(
      Object.entries(notPassed(report)).filter(
        ([id, status]) => status !== "skip" || !id.startsWith("http-stream."),
      ),
      report.toMarkdown(),
    ).toEqual([]);
  });

  it("with streaming: true, passes the whole kit, the progress stream included", async () => {
    const handler = createAzureHandler({
      secret: SECRET,
      maxBatch: 4,
      streaming: true,
      handlers,
    });
    const report = await runRuntimeAdapterConformance({
      handler,
      invoke: (request) => toAzure(request),
      toResponse,
      secret: SECRET,
      echoName: "echo",
      definition,
    });
    expect(notPassed(report), report.toMarkdown()).toEqual({});
  });

  it("the control: a host that re-serialises the JSON body fails raw-bytes", async () => {
    const handler = createAzureHandler({ secret: SECRET, handlers });
    const report = await runRuntimeAdapterConformance({
      handler,
      invoke: (request) =>
        toAzure(request, (text) => JSON.stringify(JSON.parse(text))),
      toResponse,
      secret: SECRET,
      echoName: "echo",
      definition,
      skip: ["http-stream.stream.answers"],
    });
    expect(notPassed(report)["executor.invoke.raw-bytes"]).toBe("fail");
  });

  it("refuses a streaming option that is not a boolean", () => {
    expect(() =>
      createAzureHandler({
        secret: SECRET,
        handlers,
        streaming: "yes" as unknown as boolean,
      }),
    ).toThrow("streaming must be true or false");
  });
});

describe("createHttpHandler", () => {
  it("passes the executor kit served by Bun.serve, naming itself in the handshake", async () => {
    const fetch = createHttpHandler({ secret: SECRET, maxBatch: 4, handlers });
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
    try {
      const report = await conformRemoteExecutor({
        url: `${server.url.href}jobs`,
        secret: SECRET,
        echoName: "echo",
      });
      expect(notPassed(report), report.toMarkdown()).toEqual({});
      expect(report.subject).toBe(server.url.origin);
      const handshake = await runRuntimeAdapterConformance({
        handler: fetch,
        invoke: (request) => [request] as const,
        toResponse: (response) => response,
        secret: SECRET,
        echoName: "echo",
        definition: { name: "@bunnery/jobs/adapters/http", version: "0.1.0" },
      });
      expect(notPassed(handshake)).toEqual({});
    } finally {
      await server.stop(true);
    }
  });
});
