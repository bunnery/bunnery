/**
 * The worker gateway's public types.
 */

import type {
  BunRouter,
  BunWebSocketHandlerType,
  WebSocketClientData,
} from "@bunnery/common";
import type { Server } from "bun";
import type { BunJobs } from "../BunJobs";
import type {
  RemoteEndpointTarget,
  RemoteListenOptions,
} from "../queue/endpoint/target";
import type { RemoteWorkerOptions } from "../queue/RemoteWorker";
import type { SocketData } from "../providers/ws/listen";
import type { SummonPolicy } from "../summon/types";
import type { GatewayQueue } from "./queue";

/** What each gateway socket carries in `ws.data.custom`. Internal. */
export interface GatewaySocket {
  /** The queue it serves. */
  readonly queue: GatewayQueue;
  /** Its session's inbox and close. */
  readonly socket: SocketData;
}

/** What {@link createWorkerGateway} takes. */
export interface WorkerGatewayOptions {
  /** The jobs context whose queues the gateway serves: each queue's remote worker is made with `jobs.remoteWorker()`. */
  jobs: BunJobs;
  /**
   * Where `router` is mounted, e.g. `"/jobs-gateway"`. Executors dial
   * `<basePath>/queues/<queue>`. Default `"/jobs-gateway"`.
   */
  basePath?: string;
  /**
   * The shared keys every executor's `hello` is verified against, and every
   * frame signed with: the first signs, any verifies, so a key is rotated by
   * putting the new one first, deploying, then dropping the old one. Each
   * secret at least 32 bytes, the same values the executors are given. Read
   * them from the environment; never commit one.
   */
  keys: readonly {
    /** The key's id, unique in the list: what logs and `info` name it by. */
    kid: string;
    /** The secret itself. */
    secret: string;
  }[];
  /**
   * The queues served, by name, each with its remote worker's options: a
   * worker's (`concurrency`, `lockDuration`, …), the target's that apply to
   * executors that dial in (`names`, `timeout`, `heartbeat`, …), the
   * listener's (`executors`, `advertise`) and `requireIsolation`. At least
   * one.
   */
  queues: Readonly<
    Record<
      string,
      Omit<RemoteWorkerOptions, "namespace" | "driver" | "autorun" | "summon"> &
        Pick<
          RemoteEndpointTarget,
          | "names"
          | "timeout"
          | "maxInFlight"
          | "batch"
          | "batchWindow"
          | "heartbeat"
          | "health"
        > &
        Pick<RemoteListenOptions, "executors" | "advertise"> & {
          /**
           * The isolation an executor must declare in its `hello`
           * (`createRemoteExecutor({ isolation })`) to serve this queue: a
           * boundary such as `"container"`, or `{ boundary, perJob?,
           * egress? }`, read as `SummonPolicy.requireIsolation` is. An
           * executor that declares less, or nothing, is refused with
           * `ISOLATION_REQUIRED` (WebSocket close 4403).
           *
           * The check trusts what an executor holding the key says about
           * itself and cannot verify it: it is a policy guard against a
           * misconfigured executor, not proof of isolation. Unset, nothing is
           * required.
           */
          requireIsolation?: SummonPolicy["requireIsolation"];
        }
    >
  >;
  /**
   * The bindings executors may dial: `"ws-reverse"`, a WebSocket on the
   * application's own server. Default every binding the gateway has.
   */
  bindings?: readonly "ws-reverse"[];
}

/** A mountable gateway: the router, the upgrade on the host's server, and its queues' workers. */
export interface WorkerGateway {
  /**
   * The HTTP side, mounted with `app.use(gateway.basePath, gateway.router)`:
   * `GET /healthz`, and a `426` explaining how to dial for a plain request to
   * a queue's path. An upgrade passes through it to the route `attach()`
   * registered.
   */
  readonly router: BunRouter;
  /** The normalised `basePath`, no trailing slash. */
  readonly basePath: string;
  /**
   * What the gateway serves: its path, bindings, the ids of its keys and,
   * per queue, the path executors dial and the sockets open now.
   */
  readonly info: {
    /** The normalised `basePath`. */
    readonly basePath: string;
    /** The bindings executors may dial. */
    readonly bindings: readonly "ws-reverse"[];
    /** The keys' ids, the signing one first. */
    readonly keys: readonly string[];
    /** Whether `close()` has been called. */
    readonly closed: boolean;
    /** Each served queue, by name. */
    readonly queues: Readonly<
      Record<
        string,
        {
          /** The path its executors dial. */
          readonly path: string;
          /** The executor sockets open now. */
          readonly sockets: number;
        }
      >
    >;
  };
  /**
   * Registers the executors' WebSocket route on a router that has a
   * `BunWebSocket`: a @bunnery/common `BunHttpAdapter`, its `instance`, or
   * @bunnery/nest's `getInstance()`. Throws `ConfigError` when it has none,
   * when it is attached already, or after `close()`.
   */
  attach: (target: BunRouter | { instance: BunRouter }) => void;
  /**
   * For a host on plain `Bun.serve`: `null` when `req` is not a WebSocket
   * upgrade to `<basePath>/queues/<queue>`, `undefined` once upgraded, or the
   * refusal: `404` for a queue it does not serve, `400` without the
   * subprotocol `bun-jobs.v1`, `503` after `close()`. Pass {@link handler} as
   * the server's `websocket`.
   */
  upgrade: (
    req: Request,
    server: Server<WebSocketClientData<GatewaySocket>>,
  ) => Promise<Response | undefined | null>;
  /** The executors' sockets' handler, for a plain `Bun.serve` host's `websocket`. */
  readonly handler: BunWebSocketHandlerType<GatewaySocket>;
  /**
   * Stops serving, in this order: refuses new executors at once (`503`, and
   * `/healthz` answers `503`, so a load balancer stops sending them here);
   * closes each queue's remote worker gracefully, so it claims nothing more
   * and the attempts in flight finish over their sessions, up to the
   * worker's close timeout; then ends the sessions still open (WebSocket
   * close `4503`, `DRAINING`), after which an executor's dialler dials
   * again, and reaches another host behind the same address; and removes
   * the upgrade route. Idempotent. `jobs.close()` closes the workers too.
   */
  close: () => Promise<void>;
}
