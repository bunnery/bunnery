import type { RemoteSecret } from "../signing";
import type { ConformanceFetch } from "./client";
import type { RemoteConformanceReport } from "./report";
import type {
  ConformanceContext,
  ConformanceHandlers,
  ConformanceProcess,
} from "./run";
import { ConfigError } from "../../shared/errors";
import { BINDINGS_BY_SCHEME } from "./bindings/table";
import { protocolClient } from "./client";
import { buildRemoteReport } from "./report";
import { runChecks } from "./run";
import { tierChecks } from "./tiers";

/** The job name the kit sends to see a handler-not-found answer, unless told another. */
export const DEFAULT_UNKNOWN_NAME = "bun-jobs:conformance-unknown";

/** Options for {@link conformRemoteExecutor}. */
export interface ConformRemoteExecutorOptions {
  /**
   * The candidate's URL, mount path included: what a remote worker's `url`
   * names. `http:` and `https:` today.
   */
  readonly url: string;
  /** The shared secret the candidate is configured with, or a rotation list whose first key signs. */
  readonly secret: RemoteSecret;
  /**
   * A job name the candidate runs whose handler answers its job's `data`
   * unchanged. The one cooperating handler the kit needs; everything else it
   * drives through the protocol.
   */
  readonly echoName: string;
  /** A job name the candidate does not run, for the handler-not-found check. Default `"bun-jobs:conformance-unknown"`. */
  readonly unknownName?: string;
  /** Check ids to skip, reported as skipped: for what the candidate does not claim to do. */
  readonly skip?: readonly string[];
  /**
   * How requests reach the candidate. Default the global `fetch`. Pass a
   * fetch handler (`createRemoteExecutor()`'s result) to test one with no
   * socket, or a `fetch` carrying TLS options.
   */
  readonly fetch?: ConformanceFetch;
  /** The longest one request may take, in ms. Default `10_000`. */
  readonly timeoutMs?: number;
  /**
   * Job names whose handlers follow the executors' contract, each turning on
   * the checks that need it: progress and logs, failures, timeouts, a join
   * of a redelivery, a running attempt's status, cancel and live streams.
   */
  readonly handlers?: ConformanceHandlers;
  /**
   * The candidate's process (`spawnExecutor`'s result) and a way to start
   * another with settings added: turns on drain on SIGTERM, a frozen
   * executor, key rotation and capacity. The kit kills every instance it
   * starts when the check ends.
   */
  readonly process?: ConformanceProcess;
  /**
   * Runs a real remote worker on a memory driver in front of the candidate,
   * over `http` and `http-stream`, with the echo job and the `handlers`
   * given. Default `false`.
   */
  readonly e2e?: boolean;
}

/**
 * Drives a remote executor through the protocol's rules from outside and
 * reports which it keeps: the handshake, signing and the order of its
 * refusals, invoke and batches, idempotency, fencing, status, cancel, ping,
 * health and the canary, the size limit, the `/healthz` and `/readyz`
 * probes, and, when its handshake lists `progress-stream`, the streamed
 * answer and its re-attach. It needs only a URL, the secret and one echo
 * handler, so it runs against any implementation in any language: a local
 * process, a container, a platform's dev server or a deployed function.
 *
 * Every check has a stable id, so two reports can be diffed. A feature the
 * handshake does not list skips the checks that need it. Three tiers go
 * beyond the wire, each turned on by an option: `handlers`, `process` and
 * `e2e`; without it their checks are skipped, naming the option. Pass the
 * report to `assertConformance` in any test runner:
 *
 * ```ts
 * import { assertConformance, conformRemoteExecutor } from "@bunnery/jobs/remote/testing";
 *
 * test("the executor conforms", async () => {
 *   assertConformance(
 *     await conformRemoteExecutor({ url: "http://127.0.0.1:8080/jobs", secret, echoName: "echo" }),
 *   );
 * });
 * ```
 *
 * It sends real jobs to the candidate (the echo job, the canary, an
 * unknown name), so point it at an executor that runs nothing else, never
 * one serving real work.
 *
 * @throws {ConfigError} for a URL whose scheme it has no checks for, or an
 *   empty `echoName`.
 */
export async function conformRemoteExecutor(
  options: ConformRemoteExecutorOptions,
): Promise<RemoteConformanceReport> {
  let url: URL;
  try {
    url = new URL(options.url);
  } catch {
    throw new ConfigError("conformRemoteExecutor: url is not a URL", {
      url: options.url,
    });
  }
  const bindings = BINDINGS_BY_SCHEME[url.protocol];
  if (bindings === undefined) {
    throw new ConfigError(
      `conformRemoteExecutor: no checks for ${url.protocol} URLs; it tests ${Object.keys(BINDINGS_BY_SCHEME).join(" and ")}`,
      { url: options.url },
    );
  }
  if (typeof options.echoName !== "string" || options.echoName.length === 0) {
    throw new ConfigError(
      "conformRemoteExecutor: echoName must name a job the executor runs",
    );
  }
  const context: ConformanceContext = {
    client: protocolClient({
      url: url.href,
      secret: options.secret,
      fetch: options.fetch ?? ((request) => fetch(request)),
      timeoutMs: options.timeoutMs ?? 10_000,
    }),
    echoName: options.echoName,
    unknownName: options.unknownName ?? DEFAULT_UNKNOWN_NAME,
    notes: new Map(),
    passed: new Set(),
    handlers: options.handlers,
    process: options.process,
    e2e: options.e2e === true,
  };
  const skip = new Set(options.skip ?? []);
  const checks = [];
  for (const binding of [...bindings, tierChecks]) {
    checks.push(...(await runChecks(context, binding.checks, skip)));
  }
  const declared =
    (context.notes.get("protocols") as number[] | undefined) ?? [];
  const subject = context.handshake?.name ?? url.origin;
  return buildRemoteReport(subject, declared, checks);
}
