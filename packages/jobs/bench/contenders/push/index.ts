import type { Backend } from "../../lib/types";

/**
 * Every way the push benchmarks reach a remote executor: one entry per
 * binding, per backend the jobs are claimed from.
 *
 * All of them are ours. There is no local rival to rank against (the
 * README's "Push mode" section says why), so each figure is guarded only
 * against its own baseline, and the rows of one table are compared with each
 * other: what a binding costs against plain `http`.
 */

/** How the worker reaches the executor. */
export type PushBinding = "http" | "http-stream" | "sse" | "ws" | "tcp";

/** What a push contender is measured doing. */
export type PushScenario =
  | "push-loopback"
  | "push-batch"
  | "push-workerd"
  | "gateway-loopback"
  | "target-local";

/** Where a `target-local` contender runs each attempt, on the worker's machine. */
export type LocalTarget = "in-process" | "worker-thread" | "child-process";

/** Where the executor runs, for a contender that sends its attempts out. */
export type PushHost =
  /** `createRemoteExecutor()` under Bun, in a process of its own. */
  | "bun"
  /** The Cloudflare adapter in workerd, run by miniflare. */
  | "workerd"
  /** An executor that dials in to a worker that listens. */
  | "gateway";

/** How the executor process serves a binding. */
export type ServeKind = "http" | "ws" | "tcp";

/** What every contender has, wherever its attempts run. */
interface ContenderBase {
  /** Stable id used on the command line and as the child-process selector. */
  id: string;
  /** Human-readable name for the report. */
  label: string;
  /** Where the jobs are claimed from. */
  backend: Backend;
  /** The scenarios this contender takes part in. */
  scenarios: readonly PushScenario[];
  /** A caveat printed under the table. */
  note?: string;
}

/** One binding against one backend: a remote worker and its executor. */
export interface RemoteContender extends ContenderBase {
  /** The binding the worker uses. */
  binding: PushBinding;
  /** Where the executor runs. */
  host: PushHost;
}

/**
 * One local target against one backend: a `BunQueueWorker` running the same
 * job on its own machine, the frame the push figures are read against.
 */
export interface LocalContender extends ContenderBase {
  /** Always `"local"`: the attempts never leave the machine. */
  host: "local";
  /** The worker's `target`. */
  target: LocalTarget;
}

/** A contender of either kind. */
export type PushContender = RemoteContender | LocalContender;

/** How the executor process serves each binding. */
export const SERVE_KIND: Record<PushBinding, ServeKind> = {
  http: "http",
  "http-stream": "http",
  sse: "http",
  ws: "ws",
  tcp: "tcp",
};

/**
 * What the worker's endpoint target says for a binding, given the URL the
 * executor listens on.
 *
 * `http`, `http-stream` and `sse` share one HTTP server and differ only in
 * `binding`; the WebSocket and TCP bindings are picked by the URL's scheme.
 */
export function endpointFor(
  binding: PushBinding,
  url: string,
): { url: string; binding?: string } {
  switch (binding) {
    case "http":
    case "http-stream":
    case "sse":
      return { url, binding };
    case "ws":
    case "tcp":
      return { url };
  }
}

/** The backends the loopback scenarios run on, as the plan sets them. */
const LOOPBACK_BACKENDS: readonly Backend[] = ["memory", "redis"];

/** Notes per binding, for anything that makes a figure less than face value. */
const NOTES: Partial<Record<PushBinding, string>> = {
  "http-stream":
    "each answer is streamed: a start confirmation, then the outcome, on one response",
  sse: "sessions over plain HTTP/1.1: an event stream down, signed POSTs up",
  tcp: "on loopback the frames are not sealed (sealing applies off loopback)",
};

/** Notes per local target. */
const LOCAL_NOTES: Partial<Record<LocalTarget, string>> = {
  "worker-thread": "a fresh Worker per attempt",
  "child-process": "a fresh child process per attempt",
};

/** Builds the registry. */
export function pushContenders(): PushContender[] {
  const out: PushContender[] = [];

  for (const backend of LOOPBACK_BACKENDS) {
    for (const target of [
      "in-process",
      "worker-thread",
      "child-process",
    ] as const) {
      out.push({
        id: `target-${target}-${backend}`,
        label: `${target} (${backend})`,
        backend,
        host: "local",
        target,
        scenarios: ["target-local"],
        note: LOCAL_NOTES[target],
      });
    }

    for (const binding of [
      "http",
      "http-stream",
      "sse",
      "ws",
      "tcp",
    ] as const) {
      out.push({
        id: `push-${binding}-${backend}`,
        label: `${binding} (${backend})`,
        binding,
        backend,
        host: "bun",
        // A batch shares one signed request; the session bindings carry
        // attempts one frame each, so only the two request bindings batch.
        scenarios:
          binding === "http" || binding === "http-stream"
            ? ["push-loopback", "push-batch"]
            : ["push-loopback"],
        note: NOTES[binding],
      });
    }

    out.push({
      id: `gateway-ws-${backend}`,
      label: `gateway, ws (${backend})`,
      binding: "ws",
      backend,
      host: "gateway",
      scenarios: ["gateway-loopback"],
      note: "the worker listens and the executor dials in (ws-reverse)",
    });
  }

  for (const binding of ["http", "http-stream"] as const) {
    out.push({
      id: `workerd-${binding}-memory`,
      label: `workerd, ${binding} (memory)`,
      binding,
      backend: "memory",
      host: "workerd",
      scenarios: ["push-workerd"],
      note: "the Cloudflare adapter in workerd (miniflare); runs are checked on the worker's side only",
    });
  }

  return out;
}
