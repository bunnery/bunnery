/**
 * One queue a worker gateway serves: the sockets its executors opened on the
 * host's server, handed to the queue's remote worker as the sessions of a
 * reverse execute facet. Internal.
 *
 * The facet is an ordinary `ws-reverse` one, except that it binds nothing:
 * the gateway's upgrade route (or `upgrade()`) accepts each socket on the
 * application's own server and pushes it here, and the worker's listener
 * reads them as they arrive. Everything after that (the signed `hello`, the
 * claim gate, resume) is the listening worker's, unchanged.
 */

import type { DuplexSession, ExecuteFacet } from "../provider/index";
import type { ListenSocket, SocketData } from "../providers/ws/listen";
import type { IsolationRequirement } from "../summon/isolation";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  toStandardSchema,
} from "../provider/index";
import { WS_MAX_DURATION_MS, WS_MAX_FRAME_BYTES } from "../providers/ws/facet";
import {
  openedSession,
  WS_LISTEN_MAX_BUFFERED_BYTES,
} from "../providers/ws/listen";
import { WS_CLOSE } from "../providers/ws/protocol";
import { registerAdmission } from "../queue/endpoint/listener";
import { isolationShortfall, NO_ISOLATION } from "../summon/isolation";

/** The sockets of one served queue, from upgrade to close. */
export class GatewayQueue {
  /** The queue's name. */
  readonly name: string;
  /** The path its executors dial, `<basePath>/queues/<queue>`. */
  readonly path: string;
  /** Sessions accepted and not yet read by the worker's listener. */
  readonly #arrived: DuplexSession[] = [];
  /** Wakes the listener waiting for a session. */
  #wake: (() => void) | undefined;
  /** Every socket open now, with its session's data, for `close()` and the counts. */
  readonly #sockets = new Map<SocketData, ListenSocket>();
  /** Set once the gateway closes: no socket is accepted after. */
  #closed = false;

  constructor(
    /** The queue's name. */
    name: string,
    /** The path its executors dial. */
    path: string,
  ) {
    this.name = name;
    this.path = path;
  }

  /** The sockets open now. */
  get sockets(): number {
    return this.#sockets.size;
  }

  /** Whether the gateway has closed this queue. */
  get closed(): boolean {
    return this.#closed;
  }

  /** A socket opened: its session goes to the worker's listener. */
  accept(ws: ListenSocket, data: SocketData, peer: string): void {
    if (this.#closed) {
      ws.close(WS_CLOSE.draining, "DRAINING");
      return;
    }
    this.#sockets.set(data, ws);
    this.#arrived.push(
      openedSession(
        ws,
        data,
        `gateway ${this.name} ${peer || "unknown"}`,
        WS_LISTEN_MAX_BUFFERED_BYTES,
      ),
    );
    this.#wake?.();
  }

  /** A socket closed. */
  forget(data: SocketData): void {
    this.#sockets.delete(data);
  }

  /** The listener's side: each session as it arrives, until `signal` aborts. */
  async *listen(signal: AbortSignal): AsyncGenerator<DuplexSession> {
    const onAbort = (): void => this.#wake?.();
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      while (!signal.aborted) {
        const next = this.#arrived.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        await new Promise<void>((resolve) => {
          this.#wake = resolve;
        });
        this.#wake = undefined;
      }
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }

  /** Refuses new sockets from now on, and ends every one still open (`4503`). */
  close(): void {
    this.#closed = true;
    for (const ws of this.#sockets.values()) {
      ws.close(WS_CLOSE.draining, "DRAINING");
    }
    this.#arrived.length = 0;
  }
}

/** The facet's config: the queue it reads sessions from. */
interface GatewayFacetConfig {
  /** The queue. */
  readonly queue: GatewayQueue;
}

/** Whether `value` is the facet's config. */
function isFacetConfig(value: unknown): value is GatewayFacetConfig {
  return (
    typeof value === "object" &&
    value !== null &&
    "queue" in value &&
    value.queue instanceof GatewayQueue
  );
}

/**
 * The execute provider a served queue's worker listens through. Built on
 * the public plugin API, like `wsListen`; never exported.
 */
const gatewayListen = defineComputeProvider<
  GatewayFacetConfig,
  GatewayFacetConfig
>({
  name: "@bunnery/jobs:gateway",
  version: "0.1.0",
  kind: "gateway",
  displayName: "Worker gateway (executors dial in)",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    execute: COMPUTE_PROVIDER_API.execute,
  },
  config: toStandardSchema<GatewayFacetConfig, GatewayFacetConfig>(
    (value) =>
      isFacetConfig(value)
        ? { value }
        : { issues: [{ message: "the gateway's own queue" }] },
    { vendor: "bun-jobs" },
  ),
  secrets: [],
  describe: (config) => ({ path: config.queue.path }),
  execute: (config) =>
    ({
      capabilities: {
        binding: "ws-reverse",
        shape: "session",
        direction: "reverse",
        streaming: true,
        duplex: true,
        ordered: true,
        reliable: true,
        flowControl: true,
        maxFrameBytes: WS_MAX_FRAME_BYTES,
        maxMessageBytes: WS_MAX_FRAME_BYTES,
        encoding: "text",
        // Text frames, never sealed: the application's server carries them,
        // so it is the TLS in front of it that keeps them private.
        confidential: true,
        resumable: true,
        maxDurationMs: WS_MAX_DURATION_MS,
      },
      listen: (ctx) => config.queue.listen(ctx.signal),
    }) satisfies ExecuteFacet,
});

/**
 * The configured provider for `queue`, with its `requireIsolation` check
 * registered on its facet when there is one.
 */
export function gatewayProvider(
  queue: GatewayQueue,
  isolation: IsolationRequirement | undefined,
): ReturnType<typeof gatewayListen> {
  const configured = gatewayListen({ queue });
  if (isolation !== undefined) {
    registerAdmission(configured.execute, (hello) => {
      const missing = isolationShortfall(
        hello.isolation ?? NO_ISOLATION,
        isolation,
      );
      return missing.length === 0
        ? undefined
        : {
            code: "ISOLATION_REQUIRED",
            detail: `requireIsolation is not met: the executor lacks ${missing.join(", ")}${hello.isolation === undefined ? "; it declares no isolation, which counts as none" : ""}`,
          };
    });
  }
  return configured;
}
