import type { RemoteSecret } from "../signing";
import type { RemoteConformanceReport } from "./report";
import type { ConformanceContext, ExecutorCheck } from "./run";
import { REMOTE_HEADERS } from "../constants";
import { BINDINGS_BY_SCHEME } from "./bindings/table";
import { get, protocolClient, read } from "./client";
import { DEFAULT_UNKNOWN_NAME } from "./conform";
import { buildRemoteReport } from "./report";
import { expectThat, runChecks } from "./run";
import { isJsonObject } from "../json";

/**
 * Tests a runtime adapter in the process, with no platform: each request
 * the kit sends is turned into the platform's arguments (`invoke`), handed
 * to the adapter's handler, and its result turned back (`toResponse`), so
 * every executor check runs through the adapter's own mapping, beside the
 * checks of what the adapter adds (its name in the handshake, the
 * platform's ceilings).
 */

/** What an adapter's definition said, which the handshake must agree with. */
export interface RuntimeAdapterConformanceDefinition {
  /** The adapter's name. */
  readonly name: string;
  /** Its version. */
  readonly version: string;
  /** The platform's ceiling on one invocation, in ms, when it has one. */
  readonly maxDurationMs?: number;
  /** The platform's ceiling on a body, in bytes, when it has one. */
  readonly maxBodyBytes?: number;
}

/** Options for {@link runRuntimeAdapterConformance}. */
export interface RuntimeAdapterConformanceOptions<
  TArgs extends unknown[],
  TResult,
> {
  /** The platform's handler: what the adapter's factory returned. */
  readonly handler: (...args: TArgs) => Promise<TResult>;
  /** Turns a request into the arguments the platform would call the handler with, as the platform does. */
  readonly invoke: (request: Request) => TArgs | Promise<TArgs>;
  /** Turns the handler's result into the response the platform would send, as the platform does. */
  readonly toResponse: (result: TResult) => Response | Promise<Response>;
  /** The secret the handler's executor was given. */
  readonly secret: RemoteSecret;
  /** A job name the executor runs whose handler answers its job's `data`. */
  readonly echoName: string;
  /** A job name it does not run. Default `"bun-jobs:conformance-unknown"`. */
  readonly unknownName?: string;
  /** What the adapter's definition said, checked against the handshake. */
  readonly definition: RuntimeAdapterConformanceDefinition;
  /** The URL the requests carry. Default `"https://adapter.test/jobs"`. */
  readonly url?: string;
  /** Check ids to skip. */
  readonly skip?: readonly string[];
  /** The longest one request may take, in ms. Default `10_000`. */
  readonly timeoutMs?: number;
}

/** The adapter's own checks, run after the executor's. */
function adapterChecks(
  definition: RuntimeAdapterConformanceDefinition,
): ExecutorCheck[] {
  const full = async (context: ConformanceContext) =>
    (
      await read(
        context.client,
        await context.client.send(await get(context.client)),
      )
    ).body;
  return [
    {
      id: "adapter.handshake.identity",
      level: "must",
      after: ["executor.handshake.full"],
      async run(context) {
        const body = await full(context);
        const handshake = isJsonObject(body) ? body : {};
        expectThat(
          handshake.runtime === definition.name,
          () =>
            `the handshake's runtime is ${JSON.stringify(handshake.runtime)}, not the adapter's name ${JSON.stringify(definition.name)}`,
        );
        const sdk = `${definition.name}@${definition.version}`;
        expectThat(
          handshake.sdk === sdk,
          () =>
            `the handshake's sdk is ${JSON.stringify(handshake.sdk)}, not ${JSON.stringify(sdk)}`,
        );
      },
    },
    {
      id: "adapter.handshake.ceilings",
      level: "must",
      after: ["executor.handshake.full"],
      async run(context) {
        const body = await full(context);
        const handshake = isJsonObject(body) ? body : {};
        if (definition.maxDurationMs !== undefined) {
          expectThat(
            typeof handshake.maxDurationMs === "number" &&
              handshake.maxDurationMs <= definition.maxDurationMs,
            () =>
              `the handshake advertises maxDurationMs ${JSON.stringify(handshake.maxDurationMs)}, above the platform's ${definition.maxDurationMs}`,
          );
        }
        if (definition.maxBodyBytes !== undefined) {
          expectThat(
            typeof handshake.maxBodyBytes === "number" &&
              handshake.maxBodyBytes <= definition.maxBodyBytes,
            () =>
              `the handshake advertises maxBodyBytes ${String(handshake.maxBodyBytes)}, above the platform's ${definition.maxBodyBytes}`,
          );
        }
      },
    },
    {
      id: "adapter.response.headers",
      level: "must",
      after: ["executor.signing.accepted"],
      async run(context) {
        const response = await context.client.send(await get(context.client));
        expectThat(
          response.headers.get(REMOTE_HEADERS.signature) !== null,
          "the platform's response lost the bun-jobs-signature header",
        );
        expectThat(
          (response.headers.get("content-type") ?? "").includes("json"),
          "the platform's response lost its content-type",
        );
      },
    },
  ];
}

/**
 * Runs every executor check through a runtime adapter, in this process, and
 * the adapter's own: its name and version reported in the handshake, and no
 * more than the platform's ceilings advertised. `invoke` and `toResponse`
 * stand in for the platform: write them as the platform builds its
 * arguments and reads the result, and nothing else.
 */
export async function runRuntimeAdapterConformance<
  TArgs extends unknown[],
  TResult,
>(
  options: RuntimeAdapterConformanceOptions<TArgs, TResult>,
): Promise<RemoteConformanceReport> {
  const url = new URL(options.url ?? "https://adapter.test/jobs");
  const context: ConformanceContext = {
    client: protocolClient({
      url: url.href,
      secret: options.secret,
      fetch: async (request) =>
        await options.toResponse(
          await options.handler(...(await options.invoke(request))),
        ),
      timeoutMs: options.timeoutMs ?? 10_000,
    }),
    echoName: options.echoName,
    unknownName: options.unknownName ?? DEFAULT_UNKNOWN_NAME,
    notes: {},
    passed: new Set(),
  };
  const skip = new Set(options.skip ?? []);
  const checks = [];
  for (const binding of BINDINGS_BY_SCHEME[url.protocol] ?? []) {
    checks.push(...(await runChecks(context, binding.checks, skip)));
  }
  checks.push(
    ...(await runChecks(context, adapterChecks(options.definition), skip)),
  );
  const declared = context.notes.protocols ?? [];
  return buildRemoteReport(
    `${options.definition.name}@${options.definition.version}`,
    declared,
    checks,
  );
}
