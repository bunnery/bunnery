/**
 * A compute provider's execute facet carrying a remote worker's requests:
 * a plugin for a platform's own "invoke API", written with
 * `exchangeTransport`, and every way its platform can answer.
 *
 * ```bash
 * bun 09-integrations/remote-worker-provider.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-worker-provider.ts
 * ```
 *
 * The fictional Acme platform runs functions behind an invoke API: the
 * provider finds a function by name (`locate()`), adds its own token, and
 * hands the signed request to the platform. Here the "platform" calls the
 * executor in-process, with a switch for each way a platform fails. The
 * worker builds and signs every request and verifies every answer, so the
 * provider can fail to deliver an outcome, never change one.
 *
 * It checks:
 *
 * - a job runs through the facet; the record names the located endpoint by
 *   its label and the binding the transport declares, and the token the
 *   provider logs is redacted;
 * - an answer the platform changed is never believed;
 * - each `ProviderError` kind: `auth` opens the breaker at once and the job
 *   waits in its claim; `misconfigured` makes the provider locate the
 *   endpoint again; `throttled` is waited out without opening the breaker;
 *   `transient` counts toward it; `quota` is retried after its wait;
 *   `conflict` is logged as a provider bug; any other throw counts as
 *   `transient`, with one warning;
 * - the limits: the smaller of the platform's and the executor's, one
 *   warning, a job whose timeout is too long and one too large refused up
 *   front, and attempts in flight held under the platform's `maxConcurrency`;
 * - a provider whose config validates asynchronously: the worker waits;
 * - each refusal: a `url` beside a provider that locates, no `url` for one
 *   that does not, something that is not a configured execute provider, a
 *   `"session"` facet without `open()`, one with `send` too, one the
 *   executors dial into (`direction: "reverse"`) that has `open()` and no
 *   `listen()`, an
 *   exchange facet without `send`, and a malformed binding (a working
 *   session facet is 09-integrations/remote-worker-session.ts);
 * - `binding: "http-stream"` through a facet that does not stream: refused
 *   at the handshake, the job waiting in its claim; and the target's `tls`
 *   reaching the facet's `ctx.fetch`;
 * - both conformance kits: `runExecuteConformance` on the provider, its
 *   platform a `fakeExecutePlatform` on loopback, and `conformRemoteExecutor`
 *   on the executor; each fails a planted fault (a platform that re-encodes
 *   the body, an answer re-encoded on its way back).
 */
import type { ExecuteCallContext } from "@bunnery/jobs/provider";
import process from "node:process";
import { BunJobs, ConfigError, createDriver } from "@bunnery/jobs";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  exchangeTransport,
  ProviderError,
  toStandardSchema,
} from "@bunnery/jobs/provider";
import {
  fakeExecutePlatform,
  runExecuteConformance,
} from "@bunnery/jobs/provider/testing";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { conformRemoteExecutor } from "@bunnery/jobs/remote/testing";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote worker through a provider's execute facet");

const secret = "example-secret-not-a-real-one-0123456789";
const acmeToken = "acme-token-not-a-real-one";

// --- the executor, which the platform runs ---------------------------------

/** How many jobs are running on the executor now, and the most at once. */
const running = { now: 0, most: 0 };
const executor = createRemoteExecutor({
  secret,
  name: "acme-executor",
  maxDurationMs: 300_000,
  handlers: {
    // The conformance kit's one cooperating handler (step 14).
    echo: (job) => job.data,
    resize: async (job) => ({ width: (job.data as { width?: number }).width }),
    slow: async () => {
      running.now += 1;
      running.most = Math.max(running.most, running.now);
      await Bun.sleep(40);
      running.now -= 1;
      return "done";
    },
  },
});

// --- the platform: an invoke API, with a switch for each failure ----------

/** What the platform does to the next calls: throws, or changes the answer. */
type Fault = (
  request: Request,
  ctx: ExecuteCallContext,
) => Response | undefined | Promise<Response | undefined>;
let fault: Fault | undefined;
/** How often the provider located the function. */
let located = 0;

// --- the provider: what a plugin package for Acme would export -------------

interface AcmeConfig {
  /** The function to invoke. */
  fn: string;
  /** The platform's own token: a declared secret. */
  token: string;
}

const acmeInvoke = defineComputeProvider<AcmeConfig, AcmeConfig>({
  name: "@acme/bun-jobs-provider-invoke",
  version: "1.0.0",
  kind: "acme-invoke",
  displayName: "Acme Invoke",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    execute: COMPUTE_PROVIDER_API.execute,
  },
  secrets: ["token"],
  execute: (config) =>
    exchangeTransport({
      binding: "acme-invoke",
      // The platform's own limits: 60 s an invocation, 2 kB a payload.
      maxDurationMs: 60_000,
      maxMessageBytes: 2_000,
      maxConcurrency: 1,
      confidential: true,
      locate: async () => {
        located += 1;
        return {
          url: `https://invoke.acme.example/functions/${config.fn}`,
          label: `acme:${config.fn}@eu`,
        };
      },
      send: async (request, ctx) => {
        ctx.logger.info(`invoking ${ctx.op} with token ${config.token}`);
        request.headers.set("x-acme-token", config.token);
        const early = await fault?.(request, ctx);
        return early ?? (await executor(request));
      },
    }),
});

// --- the worker -------------------------------------------------------------

const logs: { level: string; message: string; text: string }[] = [];
const jobs = new BunJobs({
  namespace: exampleNamespace("remote-worker-provider"),
  driver: createDriver(exampleDriver()),
  logger: (event) => {
    logs.push({
      level: event.level,
      message: event.message,
      text: JSON.stringify(event),
    });
  },
});
const queue = jobs.queue("media");
const worker = jobs.remoteWorker(
  "media",
  {
    provider: acmeInvoke({ fn: "media", token: acmeToken }),
    secret,
    transportRetry: { attempts: 10, maxDelay: 20 },
  },
  { pollInterval: 10, maxBlock: 20, concurrency: 4 },
);
void worker.run();

/** The messages logged at `level` since `from`. */
const logged = (level: string, from = 0) =>
  logs
    .slice(from)
    .filter((entry) => entry.level === level)
    .map((entry) => entry.message);

/** A job's stored record, once it reaches `state`. */
async function settled(id: string, state: string) {
  await waitFor(
    `job ${id} ${state}`,
    async () => (await queue.getJob(id))?.state === state,
    { timeout: 30_000 },
  );
  return (await queue.getJob(id))!;
}

/** The error a call threw, or `undefined`. */
function thrown(call: () => unknown): Error | undefined {
  try {
    call();
  } catch (error) {
    return error as Error;
  }
  return undefined;
}

/** A provider whose facet is `facet`, built from the given definition. */
function providerWith(facet: () => unknown) {
  return defineComputeProvider({
    name: "@acme/bun-jobs-provider-broken",
    version: "1.0.0",
    kind: "broken",
    apiVersion: { core: "0.1", execute: "0.1" },
    execute: facet as never,
  });
}

try {
  step("1. A job runs through the facet");
  const job = await queue.add("resize", { width: 640 });
  checkEqual(
    "the handler's result",
    (await settled(job.id, "completed")).returnValue,
    { width: 640 },
  );
  show("target", worker.target);
  checkEqual(
    "the record: the located label and the transport's binding",
    [worker.target.endpoint, worker.target.remote?.binding],
    ["acme:media@eu", "acme-invoke"],
  );
  const all = logs.map((entry) => entry.text).join("\n");
  check(
    "the provider's log line is there, its token redacted",
    all.includes("invoking") && !all.includes(acmeToken),
    logged("info"),
  );

  step("2. An answer the platform changed is never believed");
  fault = async (request, ctx) => {
    if (ctx.op !== "invoke") {
      return undefined;
    }
    const real = await executor(request);
    const text = (await real.text()).replace('"width":1', '"width":9');
    return new Response(text, { status: real.status, headers: real.headers });
  };
  let from = logs.length;
  const tampered = await queue.add("resize", { width: 1 }, { attempts: 1 });
  await waitFor("the alert", () => logged("error", from).length > 0);
  show("alert", logged("error", from)[0]);
  check(
    "refused: its signature does not verify, and the job is not completed",
    logged("error", from)[0].includes("signature does not verify") &&
      (await queue.getJob(tampered.id))?.state === "active",
    logged("error", from),
  );
  fault = undefined;
  await settled(tampered.id, "completed");
  checkEqual(
    "once the platform stops, the real answer",
    (await queue.getJob(tampered.id))?.returnValue,
    { width: 1 },
  );

  step("3. auth: the breaker opens at once, and the job waits");
  let calls = 0;
  fault = () => {
    calls += 1;
    throw new ProviderError("the token was rejected", "auth", {
      status: 403,
      platformCode: "AccessDenied",
    });
  };
  from = logs.length;
  const denied = await queue.add("resize", { width: 2 }, { attempts: 1 });
  await waitFor("the alert", () => logged("error", from).length > 0);
  show("alert", logged("error", from)[0]);
  check(
    "one call opened it, the alert names the provider and PROVIDER_AUTH",
    calls === 1 &&
      logged("error", from)[0].includes("PROVIDER_AUTH") &&
      logged("error", from)[0].includes("@acme/bun-jobs-provider-invoke"),
    { calls, alerts: logged("error", from) },
  );
  checkEqual(
    "the job still active, not failed",
    (await queue.getJob(denied.id))?.state,
    "active",
  );
  fault = undefined;
  await settled(denied.id, "completed");
  check("it completes once the platform accepts the token", true, null);

  step("4. misconfigured: the provider locates the endpoint again");
  const before = located;
  let moved = true;
  fault = (_request, ctx) => {
    if (ctx.op === "invoke" && moved) {
      moved = false;
      throw new ProviderError("no such function", "misconfigured", {
        status: 404,
        platformCode: "ResourceNotFoundException",
      });
    }
    return undefined;
  };
  const relocated = await queue.add("resize", { width: 3 }, { attempts: 1 });
  await settled(relocated.id, "completed");
  checkEqual("located once more", located - before, 1);
  fault = undefined;

  step("5. throttled: waited out, never opening the breaker");
  let throttles = 7; // more than the breaker's five in a row
  fault = (_request, ctx) => {
    if (ctx.op === "invoke" && throttles > 0) {
      throttles -= 1;
      throw new ProviderError("slow down", "throttled", {
        retryAfterMs: 5,
        platformCode: "TooManyRequestsException",
      });
    }
    return undefined;
  };
  from = logs.length;
  const throttled = await queue.add("resize", { width: 4 }, { attempts: 1 });
  const throttledDone = await settled(throttled.id, "completed");
  checkEqual(
    "completed on its first attempt, no alert",
    [throttledDone.attemptsMade, logged("error", from)],
    [1, []],
  );

  step("6. transient: counted, so five in a row open the breaker");
  let failures = 6;
  fault = (_request, ctx) => {
    if (ctx.op === "invoke" && failures > 0) {
      failures -= 1;
      throw new ProviderError("bad gateway", "transient", { status: 502 });
    }
    return undefined;
  };
  from = logs.length;
  const flaky = await queue.add("resize", { width: 5 }, { attempts: 1 });
  await settled(flaky.id, "completed");
  check(
    "the breaker opened on the failures in a row, and the job still completed",
    logged("error", from).some((line) =>
      line.includes("transport failures in a row"),
    ),
    logged("error", from),
  );

  step("7. quota: retried after the platform's wait");
  let quota = 1;
  fault = (_request, ctx) => {
    if (ctx.op === "invoke" && quota > 0) {
      quota -= 1;
      throw new ProviderError("monthly invocations used", "quota", {
        retryAfterMs: 30,
      });
    }
    return undefined;
  };
  const metered = await queue.add("resize", { width: 6 }, { attempts: 1 });
  checkEqual(
    "completed on its first attempt",
    (await settled(metered.id, "completed")).attemptsMade,
    1,
  );

  step("8. conflict: retried, and logged as a provider bug");
  let conflicts = 1;
  fault = (_request, ctx) => {
    if (ctx.op === "invoke" && conflicts > 0) {
      conflicts -= 1;
      throw new ProviderError("two answers", "conflict");
    }
    return undefined;
  };
  from = logs.length;
  const odd = await queue.add("resize", { width: 7 }, { attempts: 1 });
  await settled(odd.id, "completed");
  check(
    "one error line calling it a provider bug",
    logged("error", from).some((line) => line.includes("provider bug")),
    logged("error", from),
  );

  step("9. Anything else thrown counts as transient, with one warning");
  let throws = 2;
  fault = (_request, ctx) => {
    if (ctx.op === "invoke" && throws > 0) {
      throws -= 1;
      throw new TypeError("socket hang up");
    }
    return undefined;
  };
  from = logs.length;
  const bare = await queue.add("resize", { width: 8 }, { attempts: 1 });
  await settled(bare.id, "completed");
  checkEqual(
    "one warning, for two throws",
    logged("warn", from).filter((line) =>
      line.includes("threw something other than a ProviderError"),
    ).length,
    1,
  );
  fault = undefined;

  step("10. The limits: the smaller of each, and what cannot fit");
  check(
    "one warning: the platform's limits are below the executor's",
    logged("warn").filter((line) =>
      line.includes(
        "advertises limits its transport (acme-invoke) cannot carry",
      ),
    ).length === 1,
    logged("warn"),
  );
  const long = await queue.add("resize", {}, { attempts: 3, timeout: 120_000 });
  const longDead = await settled(long.id, "dead");
  show("too long", longDead.failedReason?.message);
  check(
    "a 120 s timeout is refused: the platform allows 60 s",
    longDead.attemptsMade === 1 &&
      longDead.failedReason!.message.includes("longer than the 60000ms"),
    longDead.failedReason,
  );
  const big = await queue.add(
    "resize",
    { blob: "x".repeat(4_000) },
    { attempts: 3 },
  );
  const bigDead = await settled(big.id, "dead");
  checkEqual(
    "a 4 kB job is refused: the platform carries 2 kB",
    [bigDead.attemptsMade, bigDead.failedReason?.name],
    [1, "RemoteMessageTooLargeError"],
  );
  const slow = await Promise.all([1, 2, 3].map(() => queue.add("slow", {})));
  for (const item of slow) {
    await settled(item.id, "completed");
  }
  checkEqual(
    "three jobs, concurrency 4, the platform's maxConcurrency 1: one at a time",
    running.most,
    1,
  );

  step("11. A config that validates asynchronously: the worker waits for it");
  let release!: () => void;
  const vault = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fromVault = defineComputeProvider<{ fn: string }, { fn: string }>({
    name: "@acme/bun-jobs-provider-vault",
    version: "1.0.0",
    kind: "vault",
    apiVersion: { core: "0.1", execute: "0.1" },
    // The token comes from a secret store that answers later.
    config: toStandardSchema<{ fn: string }, { fn: string }>(async (input) => {
      await vault;
      return { value: input as { fn: string } };
    }),
    execute: () =>
      exchangeTransport({
        binding: "vault-invoke",
        maxDurationMs: 60_000,
        maxMessageBytes: 100_000,
        send: async (request) => await executor(request),
      }),
  });
  const later = jobs.remoteWorker(
    "later",
    {
      provider: fromVault({ fn: "media" }),
      url: "https://invoke.vault.example/media",
      secret,
    },
    { pollInterval: 10, maxBlock: 20 },
  );
  void later.run();
  const pending = await jobs.queue("later").add("resize", { width: 9 });
  await Bun.sleep(100);
  checkEqual(
    "not run while the config is still validating",
    (await jobs.queue("later").getJob(pending.id))?.state,
    "active",
  );
  release();
  await waitFor(
    "it runs once the config is known",
    async () =>
      (await jobs.queue("later").getJob(pending.id))?.state === "completed",
  );
  checkEqual(
    "the binding, once known",
    later.target.remote?.binding,
    "vault-invoke",
  );
  await later.close();

  step("12. The refusals, when the worker or the provider is made");
  const plainSend = async () => new Response(null, { status: 500 });
  const refusals: [string, () => unknown, string][] = [
    [
      "a url beside a provider that locates",
      () =>
        jobs.remoteWorker("x", {
          provider: acmeInvoke({ fn: "media", token: acmeToken }),
          url: "https://invoke.acme.example/functions/media",
          secret,
        }),
      "not both",
    ],
    [
      "no url for a provider that does not locate",
      () =>
        jobs.remoteWorker("x", {
          provider: providerWith(() =>
            exchangeTransport({
              binding: "plain",
              maxDurationMs: 1_000,
              maxMessageBytes: 1_000,
              send: plainSend,
            }),
          )(),
          secret,
        }),
      "does not find the endpoint itself",
    ],
    [
      "something that is not a configured execute provider",
      () =>
        jobs.remoteWorker("x", {
          provider: { execute: {} } as never,
          secret,
        }),
      "a configured provider with an execute facet",
    ],
    [
      'a "session" facet without open()',
      () =>
        providerWith(() => ({
          capabilities: {
            ...exchangeTransport({
              binding: "acme-ws",
              maxDurationMs: 1_000,
              maxMessageBytes: 1_000,
              send: plainSend,
            }).capabilities,
            shape: "session",
            duplex: true,
            streaming: true,
          },
        }))(),
      'has shape "session" and needs an open function',
    ],
    [
      'a "session" facet that also has send, an exchange member',
      () =>
        providerWith(() => ({
          capabilities: {
            ...exchangeTransport({
              binding: "acme-ws",
              maxDurationMs: 1_000,
              maxMessageBytes: 1_000,
              send: plainSend,
            }).capabilities,
            shape: "session",
            duplex: true,
            streaming: true,
          },
          open: async () => undefined as never,
          send: plainSend,
        }))(),
      "must not have send, an exchange member",
    ],
    [
      'a "session" facet the executors dial into (direction "reverse") with open, which dials forward',
      () =>
        providerWith(() => ({
          capabilities: {
            ...exchangeTransport({
              binding: "acme-ws",
              maxDurationMs: 1_000,
              maxMessageBytes: 1_000,
              send: plainSend,
            }).capabilities,
            shape: "session",
            duplex: true,
            streaming: true,
            direction: "reverse",
          },
          open: async () => undefined as never,
        }))(),
      'has direction "reverse" (the executors dial in) and needs a listen function',
    ],
    [
      "an exchange facet without send",
      () =>
        providerWith(() => ({
          capabilities: exchangeTransport({
            binding: "acme",
            maxDurationMs: 1_000,
            maxMessageBytes: 1_000,
            send: plainSend,
          }).capabilities,
        }))(),
      "needs a send function",
    ],
    [
      "a malformed binding",
      () =>
        exchangeTransport({
          binding: "Acme Invoke",
          maxDurationMs: 1_000,
          maxMessageBytes: 1_000,
          send: plainSend,
        }),
      "needs a binding of 1-32 lowercase letters",
    ],
  ];
  for (const [label, call, message] of refusals) {
    const error = thrown(call);
    show(label, error?.message);
    check(
      `${label}: a ConfigError saying so`,
      error instanceof ConfigError && error.message.includes(message),
      error,
    );
  }

  step(
    '13. binding "http-stream" needs a facet that streams; tls reaches ctx.fetch',
  );
  // Acme's facet answers once, at the end (it declares no streaming), so a
  // target that insists on a stream is refused when it shakes hands.
  const streamFrom = logs.length;
  const insists = jobs.remoteWorker(
    "media-stream",
    {
      provider: acmeInvoke({ fn: "media", token: acmeToken }),
      secret,
      binding: "http-stream",
    },
    { pollInterval: 10, maxBlock: 20 },
  );
  void insists.run();
  const waiting = await jobs.queue("media-stream").add("resize", {});
  await waitFor("the refusal", () => logged("error", streamFrom).length > 0);
  show("alert", logged("error", streamFrom)[0]);
  check(
    "the alert says the transport cannot carry a stream",
    logged("error", streamFrom)[0]?.includes(
      'cannot carry a streamed answer, and the target\'s binding is "http-stream"',
    ) === true,
  );
  checkEqual(
    "the job waits in its claim, unfailed",
    (await jobs.queue("media-stream").getJob(waiting.id))?.state,
    "active",
  );
  await insists.close();

  // A facet that sends with ctx.fetch: the target's tls goes with each call.
  const tlsSeen: unknown[] = [];
  const viaFetch = defineComputeProvider({
    name: "@acme/bun-jobs-provider-fetch",
    version: "1.0.0",
    kind: "acme-fetch",
    apiVersion: {
      core: COMPUTE_PROVIDER_API.core,
      execute: COMPUTE_PROVIDER_API.execute,
    },
    execute: () =>
      exchangeTransport({
        binding: "acme-fetch",
        maxDurationMs: 60_000,
        maxMessageBytes: 1024 * 1024,
        locate: async () => ({ url: "https://invoke.acme.example/private" }),
        send: async (request, ctx) => {
          // Stands in for the network: records what fetch is given.
          const real = globalThis.fetch;
          globalThis.fetch = (async (input: unknown, init?: unknown) => {
            tlsSeen.push((init as { tls?: unknown } | undefined)?.tls);
            return await executor(input as Request);
          }) as typeof fetch;
          try {
            return await ctx.fetch(request);
          } finally {
            globalThis.fetch = real;
          }
        },
      }),
  });
  const privateCa =
    "-----BEGIN CERTIFICATE-----\nexample-ca-placeholder\n-----END CERTIFICATE-----";
  const pinned = jobs.remoteWorker(
    "media-tls",
    {
      provider: viaFetch(),
      secret,
      tls: { ca: privateCa, serverName: "executor.acme.internal" },
    },
    { pollInterval: 10, maxBlock: 20 },
  );
  void pinned.run();
  const viaTls = await jobs.queue("media-tls").add("resize", { width: 1 });
  await waitFor(
    "the tls job",
    async () =>
      (await jobs.queue("media-tls").getJob(viaTls.id))?.state === "completed",
  );
  check(
    "every call through ctx.fetch carried the target's tls",
    tlsSeen.length >= 2 &&
      tlsSeen.every(
        (tls) =>
          JSON.stringify(tls) ===
          JSON.stringify({
            ca: privateCa,
            serverName: "executor.acme.internal",
          }),
      ),
    tlsSeen,
  );
  await pinned.close();

  step("14. Both conformance kits: the provider's and the executor's");
  // The kit's platform is a real executor behind a loopback server, with the
  // platform's limits; the provider reaches it through the same `fault`
  // switch the steps above use, standing in for Acme's invoke API. Acme
  // marks its own failures with an `x-acme-error` header, and the provider
  // turns each into the kind it documents.
  const kinds: Record<string, "auth" | "throttled" | "misconfigured"> = {
    AccessDenied: "auth",
    TooManyRequests: "throttled",
    NoSuchFunction: "misconfigured",
  };
  /** Acme's rendering of one of its own failures. */
  const acmeFailure = (status: number, code: string) => () =>
    Response.json(
      { message: code },
      { status, headers: { "x-acme-error": code } },
    );
  /** Acme's invoke API, as the kit's fake: `rewrite` changes what it delivers. */
  const viaPlatform =
    (url: string, rewrite?: (body: string) => string): Fault =>
    async (request, ctx) => {
      const path = new URL(request.url);
      const bytes = await request.arrayBuffer();
      const body =
        rewrite !== undefined && bytes.byteLength > 0
          ? rewrite(new TextDecoder().decode(bytes))
          : bytes;
      let answer: Response;
      try {
        answer = await ctx.fetch(new URL(path.pathname + path.search, url), {
          method: request.method,
          headers: request.headers,
          body,
          signal: ctx.signal,
        });
      } catch (error) {
        throw new ProviderError("the invoke failed", "transient", {
          cause: error,
        });
      }
      const code = answer.headers.get("x-acme-error");
      if (code !== null) {
        await answer.arrayBuffer();
        throw new ProviderError(
          `the platform answered ${answer.status} ${code}`,
          kinds[code] ?? "transient",
          { status: answer.status, platformCode: code },
        );
      }
      return answer;
    };
  const limits = {
    maxDurationMs: 60_000,
    maxMessageBytes: 2_000,
    maxConcurrency: 1,
  };
  const platform = fakeExecutePlatform({
    limits,
    faults: {
      auth: acmeFailure(403, "AccessDenied"),
      throttled: acmeFailure(429, "TooManyRequests"),
      misconfigured: acmeFailure(404, "NoSuchFunction"),
      transient: acmeFailure(503, "Unavailable"),
    },
  });
  try {
    fault = viaPlatform(platform.url);
    const host = await runExecuteConformance(acmeInvoke, {
      config: { fn: "media", token: acmeToken },
      platform,
    });
    show(
      "host kit",
      host.checks.map((c) => `${c.status} ${c.id}`),
    );
    check(
      "runExecuteConformance: the provider conforms",
      host.ok && !host.checks.some((c) => c.status === "fail"),
      host.toMarkdown(),
    );
    // The control: a platform that parses and re-serialises the JSON body.
    fault = viaPlatform(platform.url, (text) =>
      JSON.stringify(JSON.parse(text), null, 2),
    );
    const reencoded = await runExecuteConformance(acmeInvoke, {
      config: { fn: "media", token: acmeToken },
      platform,
    });
    const failedIds = reencoded.checks
      .filter((c) => c.status === "fail")
      .map((c) => c.id);
    check(
      "the control: a platform that re-encodes the body fails execute.bytes.unchanged",
      !reencoded.ok && failedIds.includes("execute.bytes.unchanged"),
      failedIds,
    );
  } finally {
    fault = undefined;
    await platform.close();
  }
  const executorKit = await conformRemoteExecutor({
    url: "https://invoke.acme.example/functions/media",
    fetch: executor,
    secret,
    echoName: "echo",
  });
  check(
    "conformRemoteExecutor: the executor conforms",
    executorKit.ok,
    executorKit.toMarkdown(),
  );
  // The control: every answer re-encoded on its way back.
  const changed = await conformRemoteExecutor({
    url: "https://invoke.acme.example/functions/media",
    fetch: async (request: Request) => {
      const real = await executor(request);
      const text = await real.text();
      let again = text;
      try {
        again = JSON.stringify(JSON.parse(text), null, 2);
      } catch {}
      return new Response(again, {
        status: real.status,
        headers: real.headers,
      });
    },
    secret,
    echoName: "echo",
  });
  check(
    "the control: an answer re-encoded on its way back does not conform",
    !changed.ok,
    changed.checks.filter((c) => c.status === "fail").map((c) => c.id),
  );
} finally {
  await worker.close();
  await jobs.purge();
  await jobs.close();
}

summary();
process.exit(process.exitCode ?? 0);
