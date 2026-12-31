/**
 * The execute facet's stability gate: what has to hold before
 * `COMPUTE_PROVIDER_API.execute` leaves `0.x`.
 *
 * - every first-party runtime adapter passes the runtime adapter kit;
 * - every first-party execute provider passes both kits: the host side
 *   (`runExecuteConformance`) and, for the executor it reaches, the platform
 *   side (`conformRemoteExecutor`); a session-shape one counts towards "the
 *   first-party session transports that have shipped";
 * - `lambdaExecute` is among them;
 * - one execute provider and one session-shape transport written outside
 *   this package (an example, a third party) run both kits too.
 *
 * Each first-party adapter and execute provider must have a row here: a new
 * one fails until it has. The last test states which conditions hold, and
 * fails only when the version says `1.x` while one does not. Moving the
 * version is a decision, made when every condition holds; nothing here makes
 * it.
 */
import { getPort, noopLogger } from "@bunnery/common";
import { describe, expect, it } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { COMPUTE_PROVIDER_API } from "../../lib/provider/version";
import { runExecuteConformance } from "../../lib/provider/testing/execute";
import { fakeExecutePlatform } from "../../lib/provider/testing/executeFake";
import { lambdaExecute } from "../../lib/providers/aws";
import { httpsExecute } from "../../lib/providers/https";
import { tcpExecute, tcpListen } from "../../lib/providers/tcp";
import { udpExecute, udpListen } from "../../lib/providers/udp";
import { wsExecute, wsListen } from "../../lib/providers/ws";
import { createRemoteExecutor } from "../../lib/remote";
import { createAzureHandler } from "../../lib/remote/adapters/azure";
import { createCloudflareHandler } from "../../lib/remote/adapters/cloudflare";
import { createHttpHandler } from "../../lib/remote/adapters/http";
import { createLambdaHandler } from "../../lib/remote/adapters/lambda";
import { runRuntimeAdapterConformance } from "../../lib/remote/testing/adapter";
import { conformRemoteExecutor } from "../../lib/remote/testing/conform";
import {
  serveHttp,
  serveTcp,
  serveUdp,
  serveWebSocket,
} from "../../lib/remote/serve";
import {
  fromAzureResponse,
  fromLambdaResult,
  toAzureRequest,
  toLambdaEvent,
} from "../helpers/adapterHosts";
import { SECRET } from "../helpers/remoteExecutor";
import {
  INVOKE_CREDENTIALS,
  INVOKE_FUNCTION,
  INVOKE_REGION,
  invokeApi,
  invokeKitPlatform,
} from "./aws/fake-lambda-invoke";

/** The package root. */
const PACKAGE = join(import.meta.dir, "../..");
/** The repository root. */
const REPO = join(PACKAGE, "../..");

const handlers = { echo: (job: { data: unknown }) => job.data };

/** What every kit's report has, the summon and execute kits' and the executor kit's alike. */
interface ConformanceReport {
  /** Whether no `must` check failed. */
  readonly ok: boolean;
  /** Each check's outcome. */
  readonly checks: readonly { readonly id: string; readonly status: string }[];
  /** The report as a checklist. */
  readonly toMarkdown: () => string;
}

/** The checks a gate row may not have: any failure, a `should` included. */
function failures(report: ConformanceReport): string[] {
  return report.checks
    .filter((check) => check.status === "fail")
    .map((check) => check.id);
}

/** Every report of a row, failing the test with each that did not conform. */
function expectClean(reports: readonly ConformanceReport[]): void {
  for (const report of reports) {
    expect(failures(report), report.toMarkdown()).toEqual([]);
    expect(report.ok).toBe(true);
  }
}

/** The kit over one runtime adapter, as its platform calls it. */
type AdapterRow = () => Promise<ConformanceReport[]>;

/** One row per first-party runtime adapter, by its file under `lib/remote/adapters/`. */
const ADAPTERS: Record<string, AdapterRow> = {
  "http.ts": async () => {
    const fetch = createHttpHandler({ secret: SECRET, maxBatch: 4, handlers });
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
    try {
      return [
        await runRuntimeAdapterConformance({
          handler: fetch,
          invoke: (request) => [request] as const,
          toResponse: (response) => response,
          secret: SECRET,
          echoName: "echo",
          definition: { name: "@bunnery/jobs/adapters/http", version: "0.1.0" },
        }),
        await conformRemoteExecutor({
          url: `${server.url.href}jobs`,
          secret: SECRET,
          echoName: "echo",
        }),
      ];
    } finally {
      await server.stop(true);
    }
  },
  "cloudflare.ts": async () => {
    const worker = createCloudflareHandler<{ BUN_JOBS_SECRET: string }>({
      secret: (env) => env.BUN_JOBS_SECRET,
      maxBatch: 4,
      handlers,
    });
    return [
      await runRuntimeAdapterConformance({
        handler: worker.fetch,
        invoke: (request) =>
          [
            request,
            { BUN_JOBS_SECRET: SECRET },
            { waitUntil: () => {} },
          ] as const,
        toResponse: (response) => response,
        secret: SECRET,
        echoName: "echo",
        definition: {
          name: "@bunnery/jobs/adapters/cloudflare",
          version: "0.1.0",
        },
      }),
    ];
  },
  "lambda.ts": async () => [
    await runRuntimeAdapterConformance({
      handler: createLambdaHandler({ secret: SECRET, maxBatch: 4, handlers }),
      invoke: toLambdaEvent,
      toResponse: fromLambdaResult,
      secret: SECRET,
      echoName: "echo",
      definition: {
        name: "@bunnery/jobs/adapters/lambda",
        version: "0.1.0",
        maxDurationMs: 900_000,
        maxBodyBytes: 4_718_592,
      },
      // Lambda answers whole: its handshake lists no progress stream.
      skip: ["http-stream.stream.answers"],
    }),
  ],
  "azure.ts": async () => {
    const definition = {
      name: "@bunnery/jobs/adapters/azure",
      version: "0.1.0",
      maxDurationMs: 225_000,
    };
    return [
      await runRuntimeAdapterConformance({
        handler: createAzureHandler({ secret: SECRET, maxBatch: 4, handlers }),
        invoke: (request) => toAzureRequest(request),
        toResponse: fromAzureResponse,
        secret: SECRET,
        echoName: "echo",
        definition,
        skip: ["http-stream.stream.answers"],
      }),
      await runRuntimeAdapterConformance({
        handler: createAzureHandler({
          secret: SECRET,
          maxBatch: 4,
          streaming: true,
          handlers,
        }),
        invoke: (request) => toAzureRequest(request),
        toResponse: fromAzureResponse,
        secret: SECRET,
        echoName: "echo",
        definition,
      }),
    ];
  },
};

/** Both kits over one execute provider. */
interface ProviderRow {
  /** Whether its facet is session-shaped. */
  readonly session: boolean;
  /** Runs the host-side kit, and the platform-side kit on the executor it reaches. */
  readonly run: () => Promise<ConformanceReport[]>;
}

/** Where a session row's kit reaches the executor, and how it is stopped. */
interface SessionTarget<TConfig> {
  /** The provider's config. */
  readonly config: TConfig;
  /** Stops whatever the row started for it. */
  readonly stop: () => Promise<void>;
}

/**
 * Both kits for a session-shaped provider: the host-side kit on the facet
 * (its exchange checks do not apply to a session, and say so), and the
 * executor kit on the executor the provider reaches, served over HTTP beside
 * its session server. The executor kit has no checks of its own for the
 * `ws`, `tcp` and `udp` bindings yet, nor for an executor that dials in: those
 * transports' sessions are held to their behaviour by their own suites
 * (remote-websocket, remote-tcp*, remote-udp*, remote-*-listen).
 *
 * `target` serves the executor over the provider's binding, for a worker that
 * dials it, or names an address for the facet to listen on, for executors
 * that dial in (direction `reverse`), which needs nothing served.
 */
async function sessionRow<TConfig>(
  provider: Parameters<typeof runExecuteConformance<TConfig, TConfig>>[0],
  target: (
    executor: ReturnType<typeof createRemoteExecutor>,
  ) => Promise<SessionTarget<TConfig>>,
): Promise<ConformanceReport[]> {
  const executor = createRemoteExecutor({ secret: SECRET, handlers });
  const session = await target(executor);
  const http = serveHttp(executor, { port: 0, hostname: "127.0.0.1" });
  const platform = fakeExecutePlatform();
  try {
    return [
      await runExecuteConformance(provider, {
        config: session.config,
        platform,
      }),
      await conformRemoteExecutor({
        url: http.url.href,
        secret: SECRET,
        echoName: "echo",
      }),
    ];
  } finally {
    await platform.close();
    await http.stop(true);
    await session.stop();
  }
}

/** A loopback address for a facet the executors dial into: nothing is served on it. */
async function listenTarget<TConfig>(
  config: (port: number) => TConfig,
): Promise<SessionTarget<TConfig>> {
  return { config: config(await getPort()), stop: async () => {} };
}

/** One row per first-party execute provider, by its name. */
const PROVIDERS: Record<string, ProviderRow> = {
  "@bunnery/jobs:ws": {
    session: true,
    run: async () =>
      await sessionRow(wsExecute, async (executor) => {
        const server = serveWebSocket(executor, {
          port: 0,
          hostname: "127.0.0.1",
        });
        return {
          config: { url: server.url.href },
          stop: async () => await server.stop(true),
        };
      }),
  },
  "@bunnery/jobs:ws-reverse": {
    session: true,
    run: async () =>
      await sessionRow(
        wsListen,
        async () =>
          await listenTarget((port) => ({
            listen: `ws://127.0.0.1:${port}/jobs`,
          })),
      ),
  },
  "@bunnery/jobs:tcp": {
    session: true,
    run: async () =>
      await sessionRow(tcpExecute, async (executor) => {
        const server = serveTcp(executor, { port: 0, hostname: "127.0.0.1" });
        return {
          config: { url: server.url.href },
          stop: async () => await server.stop(true),
        };
      }),
  },
  "@bunnery/jobs:tcp-reverse": {
    session: true,
    run: async () =>
      await sessionRow(
        tcpListen,
        async () =>
          await listenTarget((port) => ({ url: `tcp://127.0.0.1:${port}` })),
      ),
  },
  "@bunnery/jobs:udp": {
    session: true,
    run: async () =>
      await sessionRow(udpExecute, async (executor) => {
        const server = await serveUdp(executor, {
          port: 0,
          hostname: "127.0.0.1",
          healthPort: 0,
        });
        return {
          config: { url: `udp://127.0.0.1:${server.port}` },
          stop: async () => await server.stop(true),
        };
      }),
  },
  "@bunnery/jobs:udp-reverse": {
    session: true,
    run: async () =>
      await sessionRow(
        udpListen,
        async () =>
          await listenTarget((port) => ({ url: `udp://127.0.0.1:${port}` })),
      ),
  },
  "@bunnery/jobs:lambda-execute": {
    session: false,
    run: async () => {
      const config = (endpoint: string) => ({
        region: INVOKE_REGION,
        functionName: INVOKE_FUNCTION,
        credentials: INVOKE_CREDENTIALS,
        endpoint,
      });
      const platform = invokeKitPlatform();
      const host = await runExecuteConformance(lambdaExecute, {
        config: config(platform.url),
        platform,
      }).finally(() => platform.close());
      // The executor kit through the facet and Invoke to the real adapter.
      const fake = invokeApi(
        createLambdaHandler({ secret: SECRET, maxBatch: 4, handlers }),
      );
      try {
        const facet = lambdaExecute(config(fake.url)).execute;
        const context = {
          signal: AbortSignal.timeout(10_000),
          logger: noopLogger,
          fetch: globalThis.fetch,
          now: Date.now,
        };
        const located = await facet.locate!(context);
        const send = facet.send!;
        const executor = await conformRemoteExecutor({
          url: located.url,
          secret: SECRET,
          echoName: "echo",
          fetch: (async (request: Request) =>
            await send(request, {
              ...context,
              kind: "job",
              op: "invoke",
              endpoint: located,
            })) as never,
          // A synchronous invoke answers once; a body over the transport's
          // limit is refused by the worker before it is sent.
          skip: ["http-stream.stream.answers", "executor.limits.too-large"],
        });
        return [host, executor];
      } finally {
        await fake.close();
      }
    },
  },
  "@bunnery/jobs:https": {
    session: false,
    run: async () => {
      const platform = fakeExecutePlatform({ passThrough: true });
      try {
        return [
          await runExecuteConformance(httpsExecute, {
            config: { url: platform.url },
            platform,
          }),
          await conformRemoteExecutor({
            url: platform.url,
            secret: platform.secret,
            echoName: "echo",
          }),
        ];
      } finally {
        await platform.close();
      }
    },
  },
};

/** The first-party adapter files. */
async function adapterFiles(): Promise<string[]> {
  return (await readdir(join(PACKAGE, "lib/remote/adapters")))
    .filter((file) => file.endsWith(".ts"))
    .sort();
}

/** Every first-party execute provider, by name, with whether it is session-shaped. */
async function executeProviders(
  dir = join(PACKAGE, "lib/providers"),
): Promise<Map<string, boolean>> {
  const found = new Map<string, boolean>();
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".ts"))) {
    const module = (await import(join(dir, file))) as Record<string, unknown>;
    for (const value of Object.values(module)) {
      const definition = (
        value as {
          definition?: {
            name?: string;
            execute?: (config: never) => unknown;
          };
        } | null
      )?.definition;
      if (
        typeof value === "function" &&
        definition?.execute !== undefined &&
        typeof definition.name === "string"
      ) {
        found.set(
          definition.name,
          PROVIDERS[definition.name]?.session ?? false,
        );
      }
    }
  }
  return found;
}

/**
 * What a file outside the package shows by running both kits: on an exchange
 * provider (one built with `exchangeTransport`), on a session transport (one
 * served with `acceptSession`, so its frames really travel), both, or
 * neither. A file that runs only one kit shows nothing.
 */
function evidenceIn(text: string): {
  exchange: boolean;
  session: boolean;
} {
  const kits =
    text.includes("runExecuteConformance(") &&
    text.includes("conformRemoteExecutor(");
  return {
    exchange: kits && text.includes("exchangeTransport("),
    session: kits && text.includes("acceptSession("),
  };
}

/** Files under `examples/` that run both kits on something of their own. */
async function outsideEvidence(): Promise<{
  exchange: string[];
  session: string[];
}> {
  const exchange: string[] = [];
  const session: string[] = [];
  const glob = new Bun.Glob("examples/**/*.ts");
  for await (const path of glob.scan({ cwd: REPO, onlyFiles: true })) {
    if (path.includes("/node_modules/")) continue;
    const found = evidenceIn(await Bun.file(join(REPO, path)).text());
    const file = relative(REPO, join(REPO, path));
    if (found.exchange) exchange.push(file);
    if (found.session) session.push(file);
  }
  return { exchange, session };
}

describe("the execute stability gate", () => {
  it("every first-party runtime adapter has a row", async () => {
    expect(await adapterFiles()).toEqual(Object.keys(ADAPTERS).sort());
  });

  for (const [file, run] of Object.entries(ADAPTERS)) {
    it(`adapters/${file} passes the runtime adapter kit`, async () => {
      expectClean(await run());
    });
  }

  it("every first-party execute provider has a row", async () => {
    expect([...(await executeProviders()).keys()].sort()).toEqual(
      Object.keys(PROVIDERS).sort(),
    );
  });

  for (const [name, row] of Object.entries(PROVIDERS)) {
    it(`${name} passes both kits`, async () => {
      expectClean(await row.run());
    });
  }

  it("the row check can fail: a provider file without a row is found (the control)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bun-jobs-gate-"));
    try {
      const provider = join(PACKAGE, "lib/provider/index.ts");
      await Bun.write(
        join(dir, "planted.ts"),
        `import { COMPUTE_PROVIDER_API, defineComputeProvider, exchangeTransport } from ${JSON.stringify(provider)};
export const planted = defineComputeProvider({
  name: "@acme/planted",
  version: "0.0.0",
  kind: "planted",
  apiVersion: { core: COMPUTE_PROVIDER_API.core, execute: COMPUTE_PROVIDER_API.execute },
  execute: () => exchangeTransport({
    binding: "planted",
    maxDurationMs: 1000,
    maxMessageBytes: 1000,
    send: async () => new Response(null),
  }),
});
`,
      );
      const found = await executeProviders(dir);
      expect([...found.keys()]).toEqual(["@acme/planted"]);
      expect(Object.keys(PROVIDERS)).not.toContain("@acme/planted");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reads the outside evidence from what a file runs both kits on", () => {
    const kits = "runExecuteConformance(p); conformRemoteExecutor(o);";
    expect(evidenceIn(`exchangeTransport({}); ${kits}`)).toEqual({
      exchange: true,
      session: false,
    });
    expect(evidenceIn(`executor.acceptSession(io); ${kits}`)).toEqual({
      exchange: false,
      session: true,
    });
    // One kit alone, or a session shape only named in a refusal, shows nothing.
    expect(
      evidenceIn(
        'exchangeTransport({}); runExecuteConformance(p); shape: "session"',
      ),
    ).toEqual({ exchange: false, session: false });
  });

  it("the examples run both kits on an outside exchange provider and an outside session transport", async () => {
    const outside = await outsideEvidence();
    expect(outside.exchange, "exchange evidence").not.toEqual([]);
    expect(outside.session, "session evidence").not.toEqual([]);
  });

  it("execute stays 0.x until every condition holds", async () => {
    const providers = await executeProviders();
    const outside = await outsideEvidence();
    const conditions: Record<string, boolean> = {
      "the Cloudflare, Lambda and generic HTTP adapters":
        "cloudflare.ts" in ADAPTERS &&
        "lambda.ts" in ADAPTERS &&
        "http.ts" in ADAPTERS,
      httpsExecute: providers.has("@bunnery/jobs:https"),
      lambdaExecute: providers.has("@bunnery/jobs:lambda-execute"),
      "a first-party session transport": [...providers.values()].includes(true),
      "an execute provider written outside the package":
        outside.exchange.length > 0,
      "a session transport written outside the package":
        outside.session.length > 0,
    };
    const missing = Object.entries(conditions)
      .filter(([, held]) => !held)
      .map(([condition]) => condition);
    const major = Number(COMPUTE_PROVIDER_API.execute.split(".")[0]);
    // While anything is missing the facet is experimental; once nothing is,
    // the move to 1.0 is a decision, not this test's.
    expect(
      { major, missing },
      `gate: ${missing.length === 0 ? "every condition holds" : `missing ${missing.join("; ")}`}`,
    ).toEqual({ major: missing.length === 0 ? major : 0, missing });
  });
});
