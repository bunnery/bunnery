import type { LogEvent } from "@bunnery/common";
import type {
  ExecuteCallContext,
  ExecuteEndpoint,
  TransportCapabilities,
} from "../../lib/provider/index";
import type { RemoteJobHandler } from "../../lib/remote";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, ConfigError, MemoryDriver } from "../../lib/index";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  exchangeTransport,
  ProviderError,
  toStandardSchema,
} from "../../lib/provider/index";
import { httpsExecute } from "../../lib/providers/https";
import { createRemoteExecutor } from "../../lib/remote";
import { testNamespace, waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";

/**
 * A remote worker whose requests go through a provider's execute facet: the
 * worker signs, the facet sends, the worker verifies. The executor is the
 * reference one, called in-process by the facet (an "invoke API") or served
 * on port 0 for `httpsExecute`.
 */

/** What each test starts, so `afterEach` ends it. */
const open: { jobs: BunJobs[]; servers: ReturnType<typeof Bun.serve>[] } = {
  jobs: [],
  servers: [],
};

afterEach(async () => {
  await Promise.all(open.jobs.map((jobs) => jobs.close()));
  await Promise.all(open.servers.map((server) => server.stop(true)));
  open.jobs = [];
  open.servers = [];
});

/** A context on a memory driver, closed after the test. */
function context(logger = noopLogger) {
  const jobs = new BunJobs({
    namespace: testNamespace("rwp"),
    driver: new MemoryDriver(),
    logger,
  });
  open.jobs.push(jobs);
  return jobs;
}

/** The stored record of a job. */
async function stored(jobs: BunJobs, id: string) {
  const record = await jobs.queue("media").getJob(id);
  if (!record) {
    throw new Error(`job ${id} is gone`);
  }
  return record;
}

/** Waits for a job to reach `state`. */
async function settles(jobs: BunJobs, id: string, state: string) {
  await waitFor(async () => (await stored(jobs, id)).state === state, {
    timeout: 5_000,
    message: async () =>
      `job ${id} never reached ${state}: ${JSON.stringify(await stored(jobs, id))}`,
  });
  return await stored(jobs, id);
}

/** The lines a test logger saw at one level. */
function lines(events: LogEvent[], level: LogEvent["level"]): string[] {
  return events
    .filter((event) => event.level === level)
    .map((event) => event.message);
}

/** A call the fake platform saw. */
interface Call {
  op: string;
  kind: string;
  endpoint: ExecuteEndpoint;
  signed: boolean;
}

/** What the fake platform's `send` does with a request, before handing it on. */
type Fault = (
  request: Request,
  context: ExecuteCallContext,
) => Response | undefined | Promise<Response | undefined>;

/**
 * A plugin's provider for a fake "invoke API": it finds the endpoint by
 * name, adds its own token header, and hands the signed request to the
 * reference executor in-process. `fault`, when set, answers first or throws.
 */
function acmeProvider(
  handlers: Record<string, RemoteJobHandler>,
  options: {
    limits?: Partial<
      Pick<
        TransportCapabilities,
        "maxDurationMs" | "maxMessageBytes" | "maxConcurrency"
      >
    >;
    executorMaxDurationMs?: number;
  } = {},
) {
  const handle = createRemoteExecutor({
    handlers,
    secret: SECRET,
    name: "acme-executor",
    ...(options.executorMaxDurationMs === undefined
      ? {}
      : { maxDurationMs: options.executorMaxDurationMs }),
  });
  const calls: Call[] = [];
  const tokens: (string | null)[] = [];
  let fault: Fault | undefined;
  let located = 0;
  const acme = defineComputeProvider<{ fn: string; token: string }>({
    name: "@acme/bun-jobs-provider-acme",
    version: "1.0.0",
    kind: "acme",
    apiVersion: {
      core: COMPUTE_PROVIDER_API.core,
      execute: COMPUTE_PROVIDER_API.execute,
    },
    secrets: ["token"],
    execute: (config) =>
      exchangeTransport({
        binding: "acme-invoke",
        maxDurationMs: options.limits?.maxDurationMs ?? 900_000,
        maxMessageBytes: options.limits?.maxMessageBytes ?? 6 * 1024 * 1024,
        ...(options.limits?.maxConcurrency === undefined
          ? {}
          : { maxConcurrency: options.limits.maxConcurrency }),
        confidential: true,
        locate: async () => {
          located += 1;
          return {
            url: `https://acme.invalid/functions/${config.fn}`,
            label: `acme:${config.fn}@eu`,
          };
        },
        send: async (request, ctx) => {
          calls.push({
            op: ctx.op,
            kind: ctx.kind,
            endpoint: ctx.endpoint,
            signed: request.headers.has("bun-jobs-signature"),
          });
          ctx.logger.info(`sending with token ${config.token}`);
          request.headers.set("x-acme-token", config.token);
          const early = await fault?.(request, ctx);
          if (early !== undefined) {
            return early;
          }
          tokens.push(request.headers.get("x-acme-token"));
          return await handle(request);
        },
      }),
  });
  return {
    provider: acme({ fn: "media", token: "acme-token-not-a-real-secret" }),
    calls,
    tokens,
    handle,
    located: () => located,
    setFault: (next: Fault | undefined) => {
      fault = next;
    },
  };
}

/**
 * A fast-polling remote worker of `media` through `provider`, running. The
 * canary and the readiness question are off unless `canary` is set, so the
 * facet's calls are the attempts' own; the health tests cover them.
 */
function remote(
  jobs: BunJobs,
  provider: ReturnType<typeof acmeProvider>["provider"],
  extra: { attempts?: number; concurrency?: number; canary?: boolean } = {},
) {
  const worker = jobs.remoteWorker(
    "media",
    {
      provider,
      secret: SECRET,
      transportRetry: { attempts: extra.attempts ?? 3, maxDelay: 20 },
      ...(extra.canary === true
        ? {}
        : { health: { canary: false, readinessIntervalMs: 0 } }),
    },
    {
      pollInterval: 5,
      maxBlock: 10,
      lockDuration: 2_000,
      ...(extra.concurrency === undefined
        ? {}
        : { concurrency: extra.concurrency }),
    },
  );
  void worker.run();
  return worker;
}

describe("a remote worker through a provider's execute facet", () => {
  it("sends the canary through the facet after the handshake, before the job", async () => {
    const platform = acmeProvider({ resize: async () => ({ bytes: 7 }) });
    const jobs = context();
    const worker = remote(jobs, platform.provider, { canary: true });
    const job = await jobs.queue("media").add("resize", {});
    await settles(jobs, job.id, "completed");
    expect(platform.calls.map((call) => call.op)).toEqual([
      "handshake",
      "invoke",
      "invoke",
    ]);
    expect(worker.target.remote?.health?.canary?.ok).toBe(true);
  });

  it("signs, lets the facet send, and verifies: the job completes", async () => {
    const platform = acmeProvider({ resize: async () => ({ bytes: 7 }) });
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    const worker = remote(jobs, platform.provider);
    const job = await jobs.queue("media").add("resize", {});
    const record = await settles(jobs, job.id, "completed");
    expect(record.returnValue).toEqual({ bytes: 7 });

    // The facet saw signed requests addressed to the endpoint it located,
    // with the op named, and its own header reached the executor.
    expect(platform.calls.map((call) => call.op)).toEqual([
      "handshake",
      "invoke",
    ]);
    expect(platform.calls.every((call) => call.signed)).toBe(true);
    expect(platform.calls.every((call) => call.kind === "job")).toBe(true);
    expect(platform.calls[0]?.endpoint).toEqual({
      url: "https://acme.invalid/functions/media",
      label: "acme:media@eu",
    });
    expect(platform.located()).toBe(1);
    expect(platform.tokens).toEqual([
      "acme-token-not-a-real-secret",
      "acme-token-not-a-real-secret",
    ]);

    // The record names the located endpoint by its label, and the binding
    // the transport declares.
    expect(worker.target).toMatchObject({
      kind: "endpoint",
      processor: "remote",
      endpoint: "acme:media@eu",
      remote: { binding: "acme-invoke", name: "acme-executor", failures: 0 },
    });

    // The facet's logger redacts the provider's declared secrets.
    const logged = JSON.stringify(events);
    expect(logged).toContain("sending with token");
    expect(logged).not.toContain("acme-token-not-a-real-secret");
  });

  it("never believes an answer the facet changed", async () => {
    const platform = acmeProvider({ resize: async () => ({ paid: false }) });
    platform.setFault(async (request, ctx) => {
      if (ctx.op !== "invoke") {
        return undefined;
      }
      const real = await platform.handle(request);
      const text = (await real.text()).replace('"paid":false', '"paid":true');
      return new Response(text, { status: real.status, headers: real.headers });
    });
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    remote(jobs, platform.provider);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    await waitFor(() => lines(events, "error").length > 0, { timeout: 5_000 });
    expect(lines(events, "error")[0]).toContain("signature does not verify");
    const record = await stored(jobs, job.id);
    expect(record.state).toBe("active");
    expect(record.returnValue).toBeNull();
  });

  it("never lets a request the facet changed run", async () => {
    let ran = 0;
    const platform = acmeProvider({
      resize: async () => {
        ran += 1;
        return "ok";
      },
    });
    platform.setFault(async (request, ctx) => {
      if (ctx.op !== "invoke") {
        return undefined;
      }
      const body = (await request.text()).replace(
        '"data":{}',
        '"data":{"x":1}',
      );
      return await platform.handle(
        new Request(request.url, {
          method: "POST",
          headers: request.headers,
          body,
        }),
      );
    });
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    remote(jobs, platform.provider);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    await waitFor(() => lines(events, "error").length > 0, { timeout: 5_000 });
    expect(lines(events, "error")[0]).toContain(
      "refused the worker's signature",
    );
    expect(ran).toBe(0);
    expect((await stored(jobs, job.id)).state).toBe("active");
  });

  it("opens the breaker at once on an auth error, failing nothing, and resumes", async () => {
    const platform = acmeProvider({ resize: async () => "ok" });
    let refusing = true;
    platform.setFault(() => {
      if (refusing) {
        throw new ProviderError("the token was rejected", "auth", {
          status: 403,
        });
      }
      return undefined;
    });
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    remote(jobs, platform.provider);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    await waitFor(() => lines(events, "error").length > 0, { timeout: 5_000 });
    const [alert] = lines(events, "error");
    expect(alert).toContain("cannot be used");
    expect(alert).toContain("PROVIDER_AUTH");
    expect(alert).toContain("@acme/bun-jobs-provider-acme");
    // One failed call opened it: no five-in-a-row.
    expect(platform.calls).toHaveLength(1);
    expect((await stored(jobs, job.id)).state).toBe("active");

    refusing = false;
    const record = await settles(jobs, job.id, "completed");
    expect(record.attemptsMade).toBe(1);
    expect(lines(events, "info").join("\n")).toContain("answers again");
    expect(lines(events, "error")).toHaveLength(1);
  });

  it("waits out a throttled platform without counting it toward the breaker", async () => {
    const platform = acmeProvider({ resize: async () => "ok" });
    let throttles = 7;
    platform.setFault((_request, ctx) => {
      if (ctx.op === "invoke" && throttles > 0) {
        throttles -= 1;
        throw new ProviderError("slow down", "throttled", {
          retryAfterMs: 5,
          platformCode: "TooManyRequestsException",
        });
      }
      return undefined;
    });
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    remote(jobs, platform.provider, { attempts: 10 });
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await settles(jobs, job.id, "completed");
    expect(record.attemptsMade).toBe(1);
    expect(throttles).toBe(0);
    // Seven throttles, more than the breaker's five: it never opened.
    expect(lines(events, "error")).toEqual([]);
  });

  it("counts transient failures toward the breaker: the negative control for throttled", async () => {
    const platform = acmeProvider({ resize: async () => "ok" });
    let failures = 7;
    platform.setFault((_request, ctx) => {
      if (ctx.op === "invoke" && failures > 0) {
        failures -= 1;
        throw new ProviderError("the platform is down", "transient", {
          status: 502,
        });
      }
      return undefined;
    });
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    remote(jobs, platform.provider, { attempts: 10 });
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    await settles(jobs, job.id, "completed");
    expect(lines(events, "error").join("\n")).toContain(
      "transport failures in a row",
    );
  });

  it("treats a throw that is not a ProviderError as transient, and says so once", async () => {
    const platform = acmeProvider({ resize: async () => "ok" });
    let throws = 2;
    platform.setFault((_request, ctx) => {
      if (ctx.op === "invoke" && throws > 0) {
        throws -= 1;
        throw new TypeError("socket hang up");
      }
      return undefined;
    });
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    remote(jobs, platform.provider);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    const record = await settles(jobs, job.id, "completed");
    expect(record.attemptsMade).toBe(1);
    const warned = lines(events, "warn").filter((line) =>
      line.includes("threw something other than a ProviderError"),
    );
    // Once per process per provider: zero here if an earlier test in this
    // process already warned for it, never two.
    expect(warned.length).toBeLessThanOrEqual(1);
  });

  it("locates the endpoint again after a misconfigured error", async () => {
    const platform = acmeProvider({ resize: async () => "ok" });
    let moved = true;
    platform.setFault((_request, ctx) => {
      if (ctx.op === "invoke" && moved) {
        moved = false;
        throw new ProviderError("no such function", "misconfigured", {
          status: 404,
          platformCode: "ResourceNotFoundException",
        });
      }
      return undefined;
    });
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    remote(jobs, platform.provider);
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    await settles(jobs, job.id, "completed");
    expect(lines(events, "error")[0]).toContain("ResourceNotFoundException");
    expect(platform.located()).toBe(2);
  });

  it("uses the smaller limits, and says once when the transport's are lower", async () => {
    const platform = acmeProvider(
      { resize: async () => "ok" },
      {
        limits: { maxDurationMs: 1_000, maxMessageBytes: 2_000 },
        executorMaxDurationMs: 300_000,
      },
    );
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    remote(jobs, platform.provider);
    const long = await jobs
      .queue("media")
      .add("resize", {}, { attempts: 3, timeout: 5_000 });
    const dead = await settles(jobs, long.id, "dead");
    expect(dead.failedReason?.message).toContain("longer than the 1000ms");

    const big = await jobs
      .queue("media")
      .add("resize", { blob: "x".repeat(4_000) }, { attempts: 3 });
    const tooLarge = await settles(jobs, big.id, "dead");
    expect(tooLarge.failedReason?.name).toBe("RemoteMessageTooLargeError");
    expect(tooLarge.attemptsMade).toBe(1);

    const small = await jobs.queue("media").add("resize", {});
    await settles(jobs, small.id, "completed");
    const warned = lines(events, "warn").filter((line) =>
      line.includes(
        "advertises limits its transport (acme-invoke) cannot carry",
      ),
    );
    expect(warned).toHaveLength(1);
  });

  it("says nothing when the transport's limits are higher than the executor's", async () => {
    const platform = acmeProvider(
      { resize: async () => "ok" },
      { executorMaxDurationMs: 60_000 },
    );
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    remote(jobs, platform.provider);
    const job = await jobs.queue("media").add("resize", {});
    await settles(jobs, job.id, "completed");
    expect(
      lines(events, "warn").filter((line) =>
        line.includes("advertises limits"),
      ),
    ).toEqual([]);
  });

  it("holds attempts in flight under the platform's maxConcurrency", async () => {
    let running = 0;
    let most = 0;
    const platform = acmeProvider(
      {
        resize: async () => {
          running += 1;
          most = Math.max(most, running);
          await Bun.sleep(40);
          running -= 1;
          return "ok";
        },
      },
      { limits: { maxConcurrency: 1 } },
    );
    const jobs = context();
    remote(jobs, platform.provider, { concurrency: 4 });
    const added = await Promise.all(
      [1, 2, 3].map(() => jobs.queue("media").add("resize", {})),
    );
    for (const job of added) {
      await settles(jobs, job.id, "completed");
    }
    expect(most).toBe(1);
  });

  it("waits for a provider whose config validates asynchronously", async () => {
    const handle = createRemoteExecutor({
      handlers: { resize: async () => "late" },
      secret: SECRET,
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = defineComputeProvider<{ fn: string }>({
      name: "@acme/bun-jobs-provider-slow",
      version: "1.0.0",
      kind: "slow",
      apiVersion: { core: "0.1", execute: "0.1" },
      config: toStandardSchema<{ fn: string }, { fn: string }>(
        async (input) => {
          await gate;
          return { value: input as { fn: string } };
        },
      ),
      execute: () =>
        exchangeTransport({
          binding: "slow",
          maxDurationMs: 60_000,
          maxMessageBytes: 1_000_000,
          send: async (request) => await handle(request),
        }),
    });
    const provider = slow({ fn: "media" });
    expect(() => provider.execute.capabilities).toThrow(
      /still being validated/,
    );
    const jobs = context();
    const worker = jobs.remoteWorker(
      "media",
      { provider, url: "https://slow.invalid/media", secret: SECRET },
      { pollInterval: 5, maxBlock: 10 },
    );
    void worker.run();
    const job = await jobs.queue("media").add("resize", {});
    await Bun.sleep(50);
    expect((await stored(jobs, job.id)).state).not.toBe("completed");
    release();
    const record = await settles(jobs, job.id, "completed");
    expect(record.returnValue).toBe("late");
    expect(worker.target.remote?.binding).toBe("slow");
  });
});

describe("httpsExecute", () => {
  it("reaches an executor over http(s) with its own headers", async () => {
    const handle = createRemoteExecutor({
      handlers: { resize: async () => "ok" },
      secret: SECRET,
    });
    const seen: (string | null)[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        seen.push(request.headers.get("authorization"));
        return await handle(request);
      },
    });
    open.servers.push(server);
    const url = `http://127.0.0.1:${server.port}/jobs`;
    const jobs = context();
    const worker = jobs.remoteWorker(
      "media",
      {
        provider: httpsExecute({
          url,
          headers: { Authorization: "Bearer platform-token-not-a-real-one" },
        }),
        secret: SECRET,
      },
      { pollInterval: 5, maxBlock: 10 },
    );
    void worker.run();
    const job = await jobs.queue("media").add("resize", {});
    await settles(jobs, job.id, "completed");
    // The handshake, the buffering probe's canary, then the invoke: its
    // facet streams, so the answer is a stream of frames.
    expect(seen).toEqual([
      "Bearer platform-token-not-a-real-one",
      "Bearer platform-token-not-a-real-one",
      "Bearer platform-token-not-a-real-one",
    ]);
    expect(worker.target).toMatchObject({
      endpoint: new URL(url).origin,
      remote: { binding: "http-stream" },
    });
  });

  for (const [name, gateway, said] of [
    [
      "a gateway's 401 in front of the executor is named as the gateway's",
      () =>
        new Response('{"message":"Unauthorized"}', {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
      "something in front of it refused the request (401)",
    ],
    [
      "a gateway's 403 with no body too",
      () => new Response(null, { status: 403 }),
      "something in front of it refused the request (403)",
    ],
    [
      "the control: the executor's own 401 is the signature's",
      undefined,
      "refused the worker's signature (401 SIGNATURE_INVALID)",
    ],
  ] as const) {
    it(name, async () => {
      const handle = createRemoteExecutor({
        handlers: { resize: async () => "ok" },
        secret: SECRET,
      });
      // The control's invoke reaches an executor with another key, which
      // refuses its signature itself.
      const other = createRemoteExecutor({
        handlers: { resize: async () => "ok" },
        secret: "another-secret-not-a-real-one-0123456789",
      });
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(request) {
          const body =
            request.method === "POST" ? await request.clone().text() : "";
          if (!body.includes('"op":"invoke"')) {
            return await handle(request);
          }
          return gateway === undefined ? await other(request) : gateway();
        },
      });
      open.servers.push(server);
      const { logger, events } = createTestLogger();
      const jobs = context(logger);
      const worker = jobs.remoteWorker(
        "media",
        {
          provider: httpsExecute({
            url: `http://127.0.0.1:${server.port}/jobs`,
          }),
          secret: SECRET,
        },
        // A claim waits for the executor until its lock runs out, so a
        // short lock keeps close() short.
        { pollInterval: 5, maxBlock: 10, lockDuration: 2_000 },
      );
      void worker.run();
      await jobs.queue("media").add("resize", {}, { attempts: 1 });
      await waitFor(() => lines(events, "error").length > 0, {
        timeout: 5_000,
      });
      expect(lines(events, "error")[0]).toContain(said);
    });
  }

  it("streams like a plain url, and answers once at the end with binding http", async () => {
    const handle = createRemoteExecutor({
      handlers: { resize: async () => "ok" },
      secret: SECRET,
    });
    const accepts: (string | null)[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        if (request.method === "POST") {
          accepts.push(request.headers.get("accept"));
        }
        return await handle(request);
      },
    });
    open.servers.push(server);
    const url = `http://127.0.0.1:${server.port}/jobs`;
    const jobs = context();
    const worker = jobs.remoteWorker(
      "media",
      { provider: httpsExecute({ url }), secret: SECRET, binding: "http" },
      { pollInterval: 5, maxBlock: 10 },
    );
    void worker.run();
    const job = await jobs.queue("media").add("resize", {});
    await settles(jobs, job.id, "completed");
    // The canary and the job, neither asking for a stream.
    expect(accepts).toHaveLength(2);
    for (const accept of accepts) {
      expect(accept).not.toContain("text/event-stream");
    }
    expect(worker.target.remote?.binding).toBe("http");
  });

  it("carries the target's tls through ctx.fetch", async () => {
    const seen: unknown[] = [];
    const handle = createRemoteExecutor({
      handlers: { resize: async () => "ok" },
      secret: SECRET,
    });
    const probe = defineComputeProvider<Record<string, never>>({
      name: "@acme/bun-jobs-provider-tls",
      version: "1.0.0",
      kind: "acme",
      apiVersion: {
        core: COMPUTE_PROVIDER_API.core,
        execute: COMPUTE_PROVIDER_API.execute,
      },
      execute: () =>
        exchangeTransport({
          binding: "acme-invoke",
          maxDurationMs: 60_000,
          maxMessageBytes: 1024 * 1024,
          locate: async () => ({ url: "https://acme.invalid/jobs" }),
          send: async (request, ctx) => {
            // ctx.fetch is the worker's, bound to the target's tls: what it
            // passes on is what a real fetch would be given.
            const real = globalThis.fetch;
            globalThis.fetch = (async (input: unknown, init?: unknown) => {
              seen.push((init as { tls?: unknown } | undefined)?.tls);
              return await handle(input as Request);
            }) as typeof fetch;
            try {
              return await ctx.fetch(request);
            } finally {
              globalThis.fetch = real;
            }
          },
        }),
    });
    const jobs = context();
    const worker = jobs.remoteWorker(
      "media",
      {
        provider: probe({}),
        secret: SECRET,
        tls: {
          ca: "-----BEGIN CERTIFICATE-----\nplaceholder\n-----END CERTIFICATE-----",
          serverName: "executor.internal",
        },
      },
      { pollInterval: 5, maxBlock: 10 },
    );
    void worker.run();
    const job = await jobs.queue("media").add("resize", {});
    await settles(jobs, job.id, "completed");
    expect(seen.length).toBeGreaterThanOrEqual(2);
    for (const tls of seen) {
      expect(tls).toEqual({
        ca: "-----BEGIN CERTIFICATE-----\nplaceholder\n-----END CERTIFICATE-----",
        serverName: "executor.internal",
      });
    }
  });

  it('refuses binding "http-stream" over a facet that cannot stream, failing nothing', async () => {
    const platform = acmeProvider({ resize: async () => "ok" });
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    const worker = jobs.remoteWorker(
      "media",
      { provider: platform.provider, secret: SECRET, binding: "http-stream" },
      { pollInterval: 5, maxBlock: 10, lockDuration: 2_000 },
    );
    void worker.run();
    const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
    await waitFor(() => lines(events, "error").length > 0, { timeout: 5_000 });
    expect(lines(events, "error")[0]).toContain(
      'its transport (acme-invoke) cannot carry a streamed answer, and the target\'s binding is "http-stream": set binding "http", or use a provider whose facet streams',
    );
    // Nothing was invoked, and the job waits in its claim, unfailed.
    expect(platform.calls.map((call) => call.op)).not.toContain("invoke");
    expect((await stored(jobs, job.id)).state).toBe("active");
  });

  for (const force of [false, true]) {
    it(`${force ? "a forced" : "a graceful"} close ends an attempt the executor never saw at once, and fails nothing`, async () => {
      const platform = acmeProvider({ resize: async () => "ok" });
      const { logger, events } = createTestLogger();
      const jobs = context(logger);
      const parked = jobs.remoteWorker(
        "media",
        { provider: platform.provider, secret: SECRET, binding: "http-stream" },
        { pollInterval: 5, maxBlock: 10, lockDuration: 2_000 },
      );
      void parked.run();
      const job = await jobs.queue("media").add("resize", {}, { attempts: 1 });
      await waitFor(() => lines(events, "error").length > 0, {
        timeout: 5_000,
      });
      expect(lines(events, "error")[0]).toContain("cannot be used");

      // The drain would wait lockDuration (2 s) for it; nothing of it runs.
      const started = performance.now();
      await parked.close(force ? { force: true } : undefined);
      expect(performance.now() - started).toBeLessThan(1_000);
      const left = await stored(jobs, job.id);
      expect(left.state).toBe("active");
      expect(left.failedReason).toBeNull();
      expect(platform.calls.map((call) => call.op)).not.toContain("invoke");

      // Its lock lapses, and the next worker runs it.
      const next = jobs.remoteWorker(
        "media",
        { provider: platform.provider, secret: SECRET },
        {
          pollInterval: 5,
          maxBlock: 10,
          lockDuration: 500,
          stalledInterval: 200,
        },
      );
      void next.run();
      const done = await waitFor(
        async () => (await stored(jobs, job.id)).state === "completed",
        { timeout: 8_000 },
      ).then(() => stored(jobs, job.id));
      expect(done.returnValue).toBe("ok");
      await next.close();
    });
  }

  it("refuses a URL or a header it cannot use", () => {
    expect(() => httpsExecute({ url: "http://example.com/jobs" })).toThrow(
      /must be https: unless it is a loopback address/,
    );
    expect(() =>
      httpsExecute({ url: "https://user:pw@example.com/jobs" }),
    ).toThrow(/must not carry credentials/);
    expect(() => httpsExecute({ url: "ftp://example.com" })).toThrow(
      /must be https:/,
    );
    expect(() =>
      httpsExecute({
        url: "https://example.com",
        headers: { "Bun-Jobs-Signature": "x" },
      }),
    ).toThrow(/cannot set bun-jobs-signature/);
    expect(() =>
      httpsExecute({ url: "https://example.com", nope: 1 } as never),
    ).toThrow(/does not take nope/);
    const provider = httpsExecute({ url: "https://worker.example.com/jobs#x" });
    expect(provider.config.url).toBe("https://worker.example.com/jobs");
    expect(provider.describe()).toEqual({
      scheme: "https",
      host: "worker.example.com",
    });
    expect(provider.execute.capabilities).toMatchObject({
      binding: "http",
      shape: "exchange",
      confidential: true,
    });
    expect(provider.summon).toBeUndefined();
  });
});

describe("an endpoint target's provider", () => {
  const located = acmeProvider({}).provider;
  const plain = httpsExecute({ url: "https://worker.example.com/jobs" });

  it("must be a configured provider with an execute facet", () => {
    const jobs = context();
    expect(() =>
      jobs.remoteWorker("media", {
        provider: { execute: {} } as never,
        secret: SECRET,
      }),
    ).toThrow(/configured provider with an execute facet/);
    const summonOnly = defineComputeProvider({
      name: "x",
      version: "1.0.0",
      kind: "x",
      apiVersion: { core: "0.1", summon: "0.2" },
      summon: () => ({
        capabilities: {
          style: "launch",
          dedupe: { kind: "none" },
          passes: "argv",
          bootBudgetMs: 1,
          shutdown: { signal: "SIGTERM", graceMs: 1 },
          maxLifetimeMs: null,
          enforcesLifetime: false,
        },
        summon: async () => ({ status: "started", handles: [] }),
      }),
    })();
    expect(() =>
      jobs.remoteWorker("media", {
        provider: summonOnly as never,
        secret: SECRET,
      }),
    ).toThrow(ConfigError);
  });

  it("takes a url or a provider that locates, not both, and needs one of them", () => {
    const jobs = context();
    expect(() =>
      jobs.remoteWorker("media", {
        provider: located,
        url: "https://worker.example.com/jobs",
        secret: SECRET,
      }),
    ).toThrow(/not both/);
    // httpsExecute locates its own URL too.
    expect(() =>
      jobs.remoteWorker("media", {
        provider: plain,
        url: "https://worker.example.com/jobs",
        secret: SECRET,
      }),
    ).toThrow(/not both/);
    const noLocate = defineComputeProvider({
      name: "y",
      version: "1.0.0",
      kind: "y",
      apiVersion: { core: "0.1", execute: "0.1" },
      execute: () =>
        exchangeTransport({
          binding: "y",
          maxDurationMs: 1_000,
          maxMessageBytes: 1_000,
          send: async () => new Response(null, { status: 500 }),
        }),
    })();
    expect(() =>
      jobs.remoteWorker("media", { provider: noLocate, secret: SECRET }),
    ).toThrow(/needs a url: its provider y does not find the endpoint itself/);
    expect(() =>
      jobs.remoteWorker("media", {
        provider: noLocate,
        url: "https://y.example.com",
        secret: SECRET,
      }),
    ).not.toThrow();
    expect(() =>
      jobs.remoteWorker("media", { secret: SECRET } as never),
    ).toThrow(/needs a url: the remote executor's address/);
  });

  it("refuses a key shorter than the executor accepts, in a list too", () => {
    const jobs = context();
    const url = "https://worker.example.com/jobs";
    const short = "k".repeat(31);
    for (const secret of [short, [SECRET, short]]) {
      expect(() => jobs.remoteWorker("media", { url, secret })).toThrow(
        'target { kind: "endpoint" }: every key of secret must be at least 32 bytes, as the executor requires',
      );
    }
    // The control: 32 bytes, counted as UTF-8, is enough.
    expect(() =>
      jobs.remoteWorker("media", { url, secret: "k".repeat(32) }),
    ).not.toThrow();
    expect(() =>
      jobs.remoteWorker("media", { url, secret: "é".repeat(16) }),
    ).not.toThrow();
  });
});
