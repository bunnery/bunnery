/**
 * The executor on four kinds of platform, through the shipped runtime
 * adapters, each behind a local stand-in that calls it the way its platform
 * does.
 *
 * ```bash
 * bun 09-integrations/runtime-adapters.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/runtime-adapters.ts
 * ```
 *
 * A platform that hands your code a `Request` runs `createHttpHandler()`.
 * One that does not gets an adapter that turns its invocation into the
 * executor's `Request`, and the `Response` into what it expects back:
 * `createCloudflareHandler()` (a module Worker's `fetch(request, env, ctx)`),
 * `createLambdaHandler()` (a function URL's payload format 2.0 event) and
 * `createAzureHandler()` (an Azure Functions v4 HTTP trigger). Nothing here
 * reaches a cloud: each platform is a few lines of `Bun.serve` that build
 * its arguments.
 *
 * It checks:
 *
 * - a job runs through each adapter, and the handshake names the adapter as
 *   the executor's runtime;
 * - Cloudflare's secret is read from `env`, and its work kept alive with
 *   `ctx.waitUntil`;
 * - Lambda and Azure answer whole (binding `http`), and the handshake never
 *   advertises more than the platform allows: 15 minutes on Lambda, 225
 *   seconds on Azure, whatever the options ask;
 * - Azure with `streaming: true` streams (binding `http-stream`);
 * - the control: a stand-in that re-serialises the JSON body, as a
 *   hand-written wrapper might, fails every invoke's signature, and the job
 *   waits in its claim instead of failing.
 */
import type { AzureHttpResponseInit } from "@bunnery/jobs/adapters/azure";
import type {
  LambdaHttpEvent,
  LambdaHttpResult,
} from "@bunnery/jobs/adapters/lambda";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { createAzureHandler } from "@bunnery/jobs/adapters/azure";
import { createCloudflareHandler } from "@bunnery/jobs/adapters/cloudflare";
import { createHttpHandler } from "@bunnery/jobs/adapters/http";
import { createLambdaHandler } from "@bunnery/jobs/adapters/lambda";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("Runtime adapters: the executor on four platforms");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";
const handlers = {
  shout: async (job: { data: unknown }) =>
    String((job.data as { text: string }).text).toUpperCase(),
};

/** A stand-in platform: `Bun.serve` on loopback, calling `fetch`. */
function platform(fetch: (request: Request) => Promise<Response>) {
  return Bun.serve({ port: 0, hostname: "127.0.0.1", fetch });
}

// --- the four platforms -----------------------------------------------------

// Anything that serves Request to Response: Bun, Deno, a route handler.
const http = platform(createHttpHandler({ secret, handlers }));

// A Cloudflare module Worker: the secret is in `env`, the work in waitUntil.
interface Env {
  BUN_JOBS_SECRET: string;
}
const worker = createCloudflareHandler<Env>({
  secret: (env) => env.BUN_JOBS_SECRET,
  handlers,
});
let keptAlive = 0;
const cloudflare = platform(
  async (request) =>
    await worker.fetch(
      request,
      { BUN_JOBS_SECRET: secret },
      {
        waitUntil: () => {
          keptAlive++;
        },
      },
    ),
);

// A Lambda function URL: the request becomes a payload format 2.0 event.
const lambdaHandler = createLambdaHandler({
  secret,
  maxDurationMs: 3_600_000, // asks for an hour; Lambda allows 15 minutes
  handlers,
});
async function toLambdaEvent(request: Request): Promise<LambdaHttpEvent> {
  const url = new URL(request.url);
  const bytes = new Uint8Array(await request.arrayBuffer());
  return {
    version: "2.0",
    rawPath: url.pathname,
    rawQueryString: url.search.slice(1),
    headers: Object.fromEntries(request.headers),
    ...(bytes.byteLength === 0
      ? {}
      : { body: bytes.toBase64(), isBase64Encoded: true }),
    requestContext: { domainName: url.host, http: { method: request.method } },
  };
}
function fromLambdaResult(result: LambdaHttpResult): Response {
  return new Response(Uint8Array.fromBase64(result.body), {
    status: result.statusCode,
    headers: result.headers,
  });
}
const lambda = platform(async (request) =>
  fromLambdaResult(await lambdaHandler(await toLambdaEvent(request))),
);

// An Azure Functions v4 HTTP trigger: its HttpRequest, an HttpResponseInit back.
function azureHost(
  handler: ReturnType<typeof createAzureHandler>,
  rewrite?: (text: string) => string,
) {
  return platform(async (request) => {
    const init: AzureHttpResponseInit = await handler({
      method: request.method,
      url: request.url,
      headers: [...request.headers],
      arrayBuffer: async () => {
        const bytes = await request.arrayBuffer();
        if (rewrite === undefined || bytes.byteLength === 0) return bytes;
        return new TextEncoder().encode(
          rewrite(new TextDecoder().decode(bytes)),
        ).buffer as ArrayBuffer;
      },
    });
    return new Response(init.body, {
      status: init.status,
      headers: init.headers,
    });
  });
}
const azure = azureHost(
  createAzureHandler({
    secret,
    maxDurationMs: 600_000, // asks for 10 minutes; the front end cuts at 230 s
    handlers,
  }),
);
const azureStreaming = azureHost(
  createAzureHandler({ secret, streaming: true, handlers }),
);
// The control: a wrapper that parses the body and writes it out again,
// indented, as some frameworks do: the same JSON, other bytes.
const reencoding = azureHost(createAzureHandler({ secret, handlers }), (text) =>
  JSON.stringify(JSON.parse(text), null, 2),
);

// --- one remote worker per platform ----------------------------------------

const jobs = new BunJobs({
  namespace: exampleNamespace("runtime-adapters"),
  driver: createDriver(exampleDriver()),
  logger: () => {},
});

/** Runs one job through the executor at `server`, and reads the worker's record. */
async function runOn(name: string, server: ReturnType<typeof platform>) {
  const queue = jobs.queue(name);
  const remote = jobs.remoteWorker(
    name,
    { url: `http://127.0.0.1:${server.port}/jobs`, secret },
    { pollInterval: 10, maxBlock: 20 },
  );
  void remote.run();
  const job = await queue.add("shout", { text: `hello from ${name}` });
  await waitFor(`${name}: the job completed`, async () => {
    return (await queue.getJob(job.id))?.state === "completed";
  });
  const done = (await queue.getJob(job.id))!;
  const target = remote.target;
  await remote.close();
  return { result: done.returnValue, remote: target.remote };
}

/** The longest attempt an executor advertises, from its public handshake (an unsigned GET). */
async function advertised(server: ReturnType<typeof platform>) {
  const answer = await fetch(`http://127.0.0.1:${server.port}/jobs`);
  return ((await answer.json()) as { maxDurationMs: number }).maxDurationMs;
}

try {
  step("1. Request to Response: createHttpHandler");
  const viaHttp = await runOn("on-http", http);
  checkEqual("the result", viaHttp.result, "HELLO FROM ON-HTTP");
  checkEqual(
    "the handshake names the adapter",
    viaHttp.remote?.runtime,
    "@bunnery/jobs/adapters/http",
  );

  step("2. A Cloudflare Worker: createCloudflareHandler");
  const viaWorker = await runOn("on-cloudflare", cloudflare);
  checkEqual("the result", viaWorker.result, "HELLO FROM ON-CLOUDFLARE");
  checkEqual(
    "the handshake names the adapter",
    viaWorker.remote?.runtime,
    "@bunnery/jobs/adapters/cloudflare",
  );
  check("the work was handed to ctx.waitUntil", keptAlive > 0, keptAlive);

  step("3. A Lambda function URL: createLambdaHandler");
  const viaLambda = await runOn("on-lambda", lambda);
  show("remote", viaLambda.remote);
  checkEqual("the result", viaLambda.result, "HELLO FROM ON-LAMBDA");
  checkEqual(
    "answered whole: binding http; at most Lambda's 15 minutes",
    [viaLambda.remote?.binding, await advertised(lambda)],
    ["http", 900_000],
  );

  step("4. An Azure Functions HTTP trigger: createAzureHandler");
  const viaAzure = await runOn("on-azure", azure);
  checkEqual("the result", viaAzure.result, "HELLO FROM ON-AZURE");
  checkEqual(
    "answered whole: binding http; at most 225 s, under the 230 s cut",
    [
      viaAzure.remote?.runtime,
      viaAzure.remote?.binding,
      await advertised(azure),
    ],
    ["@bunnery/jobs/adapters/azure", "http", 225_000],
  );
  const viaAzureStream = await runOn("on-azure-stream", azureStreaming);
  checkEqual(
    "with streaming: true, the answer streams",
    viaAzureStream.remote?.binding,
    "http-stream",
  );

  step("5. The control: a wrapper that re-encodes the body");
  const queue = jobs.queue("on-reencoding");
  const remote = jobs.remoteWorker(
    "on-reencoding",
    { url: `http://127.0.0.1:${reencoding.port}/jobs`, secret },
    { pollInterval: 10, maxBlock: 20 },
  );
  void remote.run();
  const job = await queue.add("shout", { text: "never" }, { attempts: 1 });
  // The handshake is a GET with no body, so it passes; every invoke is refused.
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  const held = (await queue.getJob(job.id))!;
  show("state", held.state);
  checkEqual(
    "not completed and not failed: the signature over the bytes did not hold",
    [held.state === "completed", held.state === "failed"],
    [false, false],
  );
  await remote.close();
} finally {
  await jobs.purge();
  await jobs.close();
  for (const server of [
    http,
    cloudflare,
    lambda,
    azure,
    azureStreaming,
    reencoding,
  ]) {
    await server.stop(true);
  }
}

summary();
