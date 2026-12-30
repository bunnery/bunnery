/**
 * `RemoteRunner`: a runner whose runs happen on a remote executor.
 */

import type { RemoteEndpointTarget } from "../queue/endpoint/target";
import type { BunRunnerOptions } from "./types";
import { BunRunner } from "./BunRunner";
import { REMOTE_RUNNER_ENDPOINT } from "./options";

/**
 * Where a {@link RemoteRunner}'s runs go: a remote worker's endpoint, its
 * `kind` optional, without the options that only batch jobs (`batch`,
 * `batchWindow`) or name them (`names`; an executor advertises the runner ids
 * it runs runs for).
 *
 * Its health checks are asked for only when a run is about to go: the
 * periodic canary and readiness question are off unless `health` turns them
 * on (`canaryIntervalMs`, `readinessIntervalMs`).
 */
export type RemoteRunnerEndpoint = Omit<
  RemoteEndpointTarget,
  "kind" | "batch" | "batchWindow" | "names"
> & {
  /** Always `"endpoint"`; optional here. */
  kind?: "endpoint";
};

/**
 * A {@link RemoteRunner}'s options: a runner's, without the ones that say
 * where and how a run executes here (`file`, `executionMode`,
 * `allowedOverrides`, `spawn`, `worker`, `inProcess`, `childDriver`,
 * `forwardLogs`), since the executor's `runs` handler runs it.
 */
export type RemoteRunnerOptions<TArgs = unknown> = Omit<
  BunRunnerOptions<TArgs>,
  | "id"
  | "file"
  | "executionMode"
  | "allowedOverrides"
  | "spawn"
  | "worker"
  | "inProcess"
  | "childDriver"
  | "forwardLogs"
>;

/**
 * A runner whose runs happen on a remote executor: the schedule, the
 * history, the overlap rules, pause, stop and kill stay with the runner,
 * while the handler the executor registered under the runner's id in
 * `createRemoteExecutor({ runs })` (from `@bunnery/jobs/remote`) runs each
 * run. Its runs record `mode: "remote"`.
 *
 * A run that fires while the executor is unreachable, not ready, or failing
 * its canary fails at once with `RemoteEndpointError`, recorded in the
 * history; one the executor has no handler for fails with
 * `HandlerNotFoundError`. A stop or a timeout asks the executor to stop the
 * run and waits `closeTimeout` (a stop, `closeTimeout + killTimeout`) for its
 * answer; without one the run is given up and recorded `detached`.
 *
 * `runner.send()` and the handler's `ctx.onMessage()` carry messages only
 * over a provider's session (a long-lived connection); on `http` and
 * `http-stream` `send()` returns `false`, with one warning per runner.
 *
 * ```ts
 * const nightly = jobs.remoteRunner("nightly-report", {
 *   url: "https://reports.example.com/jobs",
 *   secret: process.env.REPORTS_EXECUTOR_SECRET!,
 * }, { schedule: "0 2 * * *" });
 * await nightly.start();
 * ```
 */
export class RemoteRunner<
  TArgs = unknown,
  TResult = unknown,
  TToHandler = unknown,
  TFromHandler = unknown,
> extends BunRunner<TArgs, TResult, TToHandler, TFromHandler> {
  constructor(
    /** The runner's id: the executor's `runs` handler is found by it. */
    id: string,
    /** The remote executor its runs go to. */
    endpoint: RemoteRunnerEndpoint,
    /** The runner's options, as `BunRunner` takes them, without the local ones. */
    options: RemoteRunnerOptions<TArgs>,
  ) {
    // Its endpoint rides under a key no caller can spell (see
    // `REMOTE_RUNNER_ENDPOINT`), which `BunRunnerOptions` does not name.
    const runnerOptions = {
      ...options,
      id,
      file: "",
      [REMOTE_RUNNER_ENDPOINT]: remoteRunnerTarget(endpoint),
    };
    super(runnerOptions);
  }
}

/**
 * The endpoint as a target: its `kind` set, and the periodic health checks
 * off unless asked for, since a runner asks before each run instead.
 */
export function remoteRunnerTarget(
  endpoint: RemoteRunnerEndpoint,
): RemoteEndpointTarget {
  if (endpoint === null || typeof endpoint !== "object") {
    // Left to the target's own check, which names what is wrong.
    return endpoint;
  }
  return {
    ...endpoint,
    kind: "endpoint",
    health: {
      canaryIntervalMs: 0,
      readinessIntervalMs: 0,
      ...endpoint.health,
    },
  };
}
