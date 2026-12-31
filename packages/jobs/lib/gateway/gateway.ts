/**
 * `createWorkerGateway`: one mount in an existing application that serves
 * the remote executors of many queues, each queue's through a remote worker
 * of its own that listens on the application's server rather than a port of
 * its own.
 */

import type {
  BunRequest,
  BunResponse,
  BunWebSocketHandlerType,
  RouterHandler,
  WebSocketClientData,
} from "@bunnery/common";
import type { BunJobs } from "../BunJobs";
import type { RemoteEndpointTarget } from "../queue/endpoint/target";
import type { RemoteWorker } from "../queue/RemoteWorker";
import type { IsolationRequirement } from "../summon/isolation";
import type {
  GatewaySocket,
  WorkerGateway,
  WorkerGatewayOptions,
} from "./types";
import { BunRouter } from "@bunnery/common";
import {
  socketClosed,
  socketData,
  socketDrained,
  socketMessage,
} from "../providers/ws/listen";
import { WS_SUBPROTOCOL } from "../providers/ws/protocol";
import { MIN_SECRET_KEY_BYTES } from "../remote/constants";
import { problemBody } from "../remote/executor/http";
import { ConfigError } from "../shared/errors";
import { readIsolationRequirement } from "../summon/isolation";
import { gatewayProvider, GatewayQueue } from "./queue";

/** `basePath` when none is given. */
const DEFAULT_BASE_PATH = "/jobs-gateway";

/** Every binding the gateway has. */
const BINDINGS: readonly "ws-reverse"[] = ["ws-reverse"];

/** What a queue's path segment may not hold: a route pattern's own characters. */
const BASE_PATH = /^\/[\w\-./~%]*$/;

/**
 * The keys a queue's options take that are no worker's and no listener's:
 * each is refused with the reason, rather than passed on and ignored.
 */
const NOT_FOR_A_QUEUE: Readonly<Record<string, string>> = {
  url: "executors dial the gateway, which needs no executor address",
  listen: "the gateway listens on the application's server",
  provider: "the gateway carries the sessions itself",
  secret: "the gateway's keys sign every queue's sessions",
  sessions: "the executors that dial in decide their own sessions",
  binding: "the executors that dial in decide their own sessions",
  tls: "the application's server holds the certificate",
  headers: "executors dial the gateway, which sends no request headers",
  introspectTtl: "an executor that dials in sends its handshake document",
  transportRetry: "executors dial the gateway, which retries no requests",
  target: "a queue's worker is a remote worker",
  summon: "a gateway's executors are not summoned",
  autorun: "the gateway runs its workers",
  namespace: "the workers take the jobs context's",
  driver: "the workers take the jobs context's",
};

/** The target keys a queue's options carry to its remote worker's endpoint. */
type TargetKey =
  | "names"
  | "timeout"
  | "maxInFlight"
  | "batch"
  | "batchWindow"
  | "heartbeat"
  | "health";

/** One refusal of an upgrade: its status and body. */
interface Refusal {
  /** The HTTP status. */
  readonly status: number;
  /** The body. */
  readonly body: string;
  /** Its content type. */
  readonly type: string;
}

/** An RFC 9457 problem refusal, in the protocol's `urn:bun-jobs:error:<CODE>` form. */
function problemRefusal(
  status: number,
  code: "VALIDATION" | "DRAINING",
  detail: string,
): Refusal {
  return {
    status,
    body: JSON.stringify(problemBody(status, code, { detail })),
    type: "application/problem+json",
  };
}

/** A plain-text refusal. */
function textRefusal(status: number, body: string): Refusal {
  return { status, body, type: "text/plain; charset=utf-8" };
}

/** Whether a request asks to upgrade, read through `header`. */
function wantsUpgrade(
  method: string,
  header: (name: string) => string | null | undefined,
): boolean {
  return (
    method.toUpperCase() === "GET" &&
    (header("upgrade") ?? "").toLowerCase() === "websocket"
  );
}

/** Whether the client offered the protocol's subprotocol. */
function offersSubprotocol(header: string | null | undefined): boolean {
  return (header ?? "")
    .split(",")
    .map((name) => name.trim())
    .includes(WS_SUBPROTOCOL);
}

/** `basePath`, checked and normalised: no trailing slash, `""` for the root. */
function readBasePath(value: unknown): string {
  if (value === undefined) {
    return DEFAULT_BASE_PATH;
  }
  if (typeof value !== "string" || !BASE_PATH.test(value)) {
    throw new ConfigError(
      'createWorkerGateway(): basePath must be a path starting with "/", e.g. "/jobs-gateway"',
      { key: "basePath" },
    );
  }
  return value.replace(/\/+$/, "");
}

/**
 * Whether `value` is a jobs context: read by what the gateway calls on it,
 * so an app's bundle of the gateway does not carry `BunJobs` a second time.
 */
function isJobs(value: unknown): value is BunJobs {
  return (
    typeof value === "object" &&
    value !== null &&
    "remoteWorker" in value &&
    typeof value.remoteWorker === "function" &&
    "logger" in value
  );
}

/** Whether `value` is an object, not an array, whose members can be read by name. */
function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One key of `keys`, checked, or a `ConfigError` naming its place. */
function readKey(
  entry: unknown,
  index: number,
): { kid: string; secret: string } {
  if (
    !isObject(entry) ||
    !("kid" in entry) ||
    typeof entry.kid !== "string" ||
    entry.kid.length === 0 ||
    !("secret" in entry) ||
    typeof entry.secret !== "string"
  ) {
    throw new ConfigError(
      `createWorkerGateway(): keys[${index}] must be { kid, secret }, with kid a non-empty string`,
      { key: `keys[${index}]` },
    );
  }
  return { kid: entry.kid, secret: entry.secret };
}

/** `keys`, checked: the secrets, the signing one first, and their ids. */
function readKeys(value: unknown): {
  secrets: string[];
  kids: string[];
} {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ConfigError(
      "createWorkerGateway() needs keys: at least one { kid, secret }",
      { key: "keys" },
    );
  }
  const secrets: string[] = [];
  const kids: string[] = [];
  const encoder = new TextEncoder();
  for (let index = 0; index < value.length; index++) {
    const { kid, secret } = readKey(value[index], index);
    if (kids.includes(kid)) {
      throw new ConfigError(
        `createWorkerGateway(): the key id ${JSON.stringify(kid)} appears twice in keys`,
        { key: `keys[${index}].kid` },
      );
    }
    if (encoder.encode(secret).byteLength < MIN_SECRET_KEY_BYTES) {
      throw new ConfigError(
        `createWorkerGateway(): the secret of key ${JSON.stringify(kid)} must be at least ${MIN_SECRET_KEY_BYTES} bytes, as the executors require`,
        { key: `keys[${index}].secret` },
      );
    }
    kids.push(kid);
    secrets.push(secret);
  }
  return { secrets, kids };
}

/** Whether `value` is one of the gateway's bindings. */
function isBinding(value: unknown): value is "ws-reverse" {
  return value === "ws-reverse";
}

/** `bindings`, checked. */
function readBindings(value: unknown): readonly "ws-reverse"[] {
  if (value === undefined) {
    return BINDINGS;
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new ConfigError(
      `createWorkerGateway(): bindings must be a non-empty list of ${BINDINGS.join(", ")}`,
      { key: "bindings" },
    );
  }
  const bindings = [...new Set(value.filter(isBinding))];
  if (bindings.length === 0 || value.some((binding) => !isBinding(binding))) {
    throw new ConfigError(
      `createWorkerGateway(): bindings has ${JSON.stringify(value.find((binding) => !isBinding(binding)))}: the gateway's bindings are ${BINDINGS.join(", ")}`,
      { key: "bindings" },
    );
  }
  return bindings;
}

/** A queue's `requireIsolation`, read as the summon policy's, its refusal naming the queue. */
function isolationOf(
  queue: string,
  value: WorkerGatewayOptions["queues"][string]["requireIsolation"],
): IsolationRequirement | undefined {
  try {
    return readIsolationRequirement(value);
  } catch (error) {
    if (error instanceof ConfigError) {
      throw new ConfigError(
        `createWorkerGateway(): queues.${queue}.${error.message}`,
        { queue, key: "requireIsolation" },
      );
    }
    throw error;
  }
}

/**
 * Creates a worker gateway: a router to mount in an existing application
 * and a WebSocket route on its server, through which the remote executors
 * of every queue in `queues` dial in. Each queue is served by a remote
 * worker of its own, made with `jobs.remoteWorker()` and run at once: it
 * claims only as many jobs as its connected executors have room for, and
 * renews, settles, retries and records each one exactly as any worker does.
 * The executors hold no driver and no database address.
 *
 * ```ts
 * const gateway = createWorkerGateway({
 *   jobs,
 *   basePath: "/jobs-gateway",
 *   keys: [{ kid: "2026-12", secret: process.env.GATEWAY_KEY! }],
 *   queues: { reports: { concurrency: 32 } },
 * });
 * app.use(gateway.basePath, gateway.router);
 * gateway.attach(app);
 * ```
 *
 * Executors dial `wss://<host><basePath>/queues/<queue>` with
 * `dialWebSocket()` from `@bunnery/jobs/remote/serve`, holding one of the
 * keys' secrets. Serve the application over TLS (or behind a proxy that
 * terminates it): the frames carry every job's data.
 *
 * @throws {ConfigError} for options it refuses: no `jobs`, no keys or a key
 *   under 32 bytes, no queue, a queue option no remote worker takes, a
 *   `requireIsolation` of the wrong shape, an unknown binding; and whatever
 *   `jobs.remoteWorker()` refuses in a queue's options.
 */
export function createWorkerGateway(
  options: WorkerGatewayOptions,
): WorkerGateway {
  if (!isObject(options)) {
    throw new ConfigError("createWorkerGateway() takes an options object");
  }
  const { jobs } = options;
  if (!isJobs(jobs)) {
    throw new ConfigError(
      "createWorkerGateway() needs jobs: the BunJobs whose queues it serves",
      { key: "jobs" },
    );
  }
  const basePath = readBasePath(options.basePath);
  const { secrets, kids } = readKeys(options.keys);
  const bindings = readBindings(options.bindings);
  if (!isObject(options.queues) || Object.keys(options.queues).length === 0) {
    throw new ConfigError(
      "createWorkerGateway() needs queues: at least one queue to serve, by name",
      { key: "queues" },
    );
  }
  const pattern = `${basePath}/queues/:queue`;
  const queues = new Map<string, GatewayQueue>();
  const workers: RemoteWorker[] = [];
  // Every queue is checked before any worker exists, so a refusal leaves
  // nothing running.
  const plans = Object.entries(options.queues).map(([name, given]) => {
    if (!isObject(given)) {
      throw new ConfigError(
        `createWorkerGateway(): queues.${name} must be an object of the queue's options`,
        { queue: name },
      );
    }
    for (const key of Object.keys(given)) {
      const reason = NOT_FOR_A_QUEUE[key];
      if (reason !== undefined) {
        throw new ConfigError(
          `createWorkerGateway(): queues.${name} does not take ${key}: ${reason}`,
          { queue: name, key },
        );
      }
    }
    const {
      requireIsolation,
      executors,
      advertise,
      names,
      timeout,
      maxInFlight,
      batch,
      batchWindow,
      heartbeat,
      health,
      ...worker
    } = given;
    const isolation = isolationOf(name, requireIsolation);
    const target: Pick<RemoteEndpointTarget, TargetKey> = {
      ...(names === undefined ? {} : { names }),
      ...(timeout === undefined ? {} : { timeout }),
      ...(maxInFlight === undefined ? {} : { maxInFlight }),
      ...(batch === undefined ? {} : { batch }),
      ...(batchWindow === undefined ? {} : { batchWindow }),
      ...(heartbeat === undefined ? {} : { heartbeat }),
      ...(health === undefined ? {} : { health }),
    };
    const queue = new GatewayQueue(
      name,
      `${basePath}/queues/${encodeURIComponent(name)}`,
    );
    return { name, queue, isolation, executors, advertise, target, worker };
  });

  try {
    for (const plan of plans) {
      queues.set(plan.name, plan.queue);
      workers.push(
        jobs.remoteWorker(
          plan.name,
          {
            ...plan.target,
            provider: gatewayProvider(plan.queue, plan.isolation),
            secret: secrets,
            listen: {
              url: `gateway:${plan.queue.path}`,
              ...(plan.executors === undefined
                ? {}
                : { executors: plan.executors }),
              ...(plan.advertise === undefined
                ? {}
                : { advertise: plan.advertise }),
            },
          },
          plan.worker,
        ),
      );
    }
  } catch (error) {
    // A queue the jobs context refused: the workers made before it go.
    for (const worker of workers) {
      void worker.close({ force: true });
    }
    throw error;
  }
  for (const [index, worker] of workers.entries()) {
    const name = plans[index]!.name;
    worker.run().catch((error: unknown) => {
      jobs.logger.error(
        `The worker gateway's worker for queue ${name} stopped: ${error instanceof Error ? error.message : String(error)}`,
        { queue: name, error },
      );
    });
  }

  let closed = false;
  let closing: Promise<void> | undefined;
  /** The router `attach()` registered the route on, to remove it at close. */
  let attachedTo: BunRouter | undefined;

  /** Why an upgrade to `queueName` is refused, or `undefined` to let it through. */
  const refusal = (
    queueName: string,
    subprotocols: string | null | undefined,
  ): Refusal | undefined => {
    if (closed) {
      return problemRefusal(
        503,
        "DRAINING",
        "The worker gateway is closed: dial another host",
      );
    }
    if (!queues.has(queueName)) {
      return textRefusal(
        404,
        `The worker gateway serves no queue named ${JSON.stringify(queueName)}`,
      );
    }
    if (!offersSubprotocol(subprotocols)) {
      return problemRefusal(
        400,
        "VALIDATION",
        `Executors dial this queue over a WebSocket that offers the subprotocol ${WS_SUBPROTOCOL}`,
      );
    }
    return undefined;
  };

  /** Sends `refused` on a routed response. */
  const send = (res: BunResponse, refused: Refusal): void => {
    res.setHeader("content-type", refused.type);
    res.setHeader("cache-control", "no-store");
    res.status(refused.status).send(refused.body);
  };

  /** The socket data for an accepted upgrade to `queue`. */
  const custom = (queue: GatewayQueue): GatewaySocket => ({
    queue,
    socket: socketData(),
  });

  const handler: BunWebSocketHandlerType<GatewaySocket> = {
    open(ws) {
      const { queue, socket } = ws.data.custom;
      queue.accept(ws, socket, ws.data.ip ?? ws.remoteAddress);
    },
    message(ws, message) {
      socketMessage(ws, ws.data.custom.socket, message);
    },
    drain(ws) {
      socketDrained(ws.data.custom.socket);
    },
    close(ws, code, reason) {
      const { queue, socket } = ws.data.custom;
      queue.forget(socket);
      socketClosed(socket, code, reason);
    },
  };

  // The router's own routes, relative to its mount.
  const router = new BunRouter();
  router.get("/healthz", (_req, res) => {
    res.setHeader("cache-control", "no-store");
    if (closed) {
      res.status(503).json({ status: "closed" });
      return;
    }
    res.json({
      status: "ok",
      queues: Object.fromEntries(
        [...queues].map(([name, queue]) => [name, { sessions: queue.sockets }]),
      ),
    });
  });
  const queueRoute: RouterHandler = (req, res, next) => {
    if (wantsUpgrade(req.method, (name) => req.getHeader(name))) {
      if (closed) {
        // `close()` removed the upgrade route: the refusal is answered here.
        send(res, refusal("", req.getHeader("sec-websocket-protocol"))!);
        return;
      }
      // The upgrade is the route `attach()` registered on the host.
      next("router");
      return;
    }
    const name = String(req.params.queue ?? "");
    const queue = queues.get(name);
    if (queue === undefined) {
      send(
        res,
        textRefusal(
          404,
          `The worker gateway serves no queue named ${JSON.stringify(name)}`,
        ),
      );
      return;
    }
    res.setHeader("upgrade", "websocket");
    send(
      res,
      textRefusal(
        426,
        `Executors dial ${queue.path} over a WebSocket, with the subprotocol ${WS_SUBPROTOCOL}`,
      ),
    );
  };
  router.all("/queues/:queue", queueRoute);

  /** The guard ahead of the upgrade route: refuses, or hands on. */
  const guard: RouterHandler = (req: BunRequest, res, next) => {
    if (!wantsUpgrade(req.method, (name) => req.getHeader(name))) {
      next();
      return;
    }
    const refused = refusal(
      String(req.params.queue ?? ""),
      req.getHeader("sec-websocket-protocol"),
    );
    if (refused !== undefined) {
      send(res, refused);
      return;
    }
    next();
  };

  const attach: WorkerGateway["attach"] = (target) => {
    if (closed) {
      throw new ConfigError("attach(): the worker gateway is closed");
    }
    if (attachedTo !== undefined) {
      throw new ConfigError(
        "attach(): the worker gateway is attached already",
        {
          path: pattern,
        },
      );
    }
    const host = target instanceof BunRouter ? target : target.instance;
    if (host.getBunWebsocket() === undefined) {
      throw new ConfigError(
        "attach() needs a router with a BunWebSocket (a BunHttpAdapter, its `instance`, or @bunnery/nest's `getInstance()`), and none is attached, so executors could never connect; on a plain Bun.serve, use upgrade() and handler instead",
        { path: pattern },
      );
    }
    host.ws<GatewaySocket>(pattern, guard, handler, {
      onUpgrade: (req) => {
        const queue = queues.get(String(req.params.queue ?? ""));
        return queue === undefined
          ? undefined
          : {
              custom: custom(queue),
              headers: { "sec-websocket-protocol": WS_SUBPROTOCOL },
            };
      },
    });
    attachedTo = host;
  };

  const upgrade: WorkerGateway["upgrade"] = async (req, server) => {
    if (!wantsUpgrade(req.method, (name) => req.headers.get(name))) {
      return null;
    }
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      return null;
    }
    const prefix = `${basePath}/queues/`;
    if (
      !url.pathname.startsWith(prefix) ||
      url.pathname.slice(prefix.length).includes("/")
    ) {
      return null;
    }
    let name: string;
    try {
      name = decodeURIComponent(url.pathname.slice(prefix.length));
    } catch {
      return null;
    }
    const refused = refusal(name, req.headers.get("sec-websocket-protocol"));
    if (refused !== undefined) {
      return new Response(refused.body, {
        status: refused.status,
        headers: { "content-type": refused.type, "cache-control": "no-store" },
      });
    }
    const queue = queues.get(name)!;
    const data: WebSocketClientData<GatewaySocket> = {
      host: url.host,
      path: url.pathname,
      search: url.search,
      hash: "",
      originalUrl: `${url.pathname}${url.search}`,
      headers: req.headers,
      custom: custom(queue),
      route: pattern,
      params: { queue: name },
      ip: server.requestIP(req)?.address ?? "",
      ...(typeof server.port === "number" ? { port: server.port } : {}),
    };
    const upgraded = server.upgrade(req, {
      data,
      headers: { "sec-websocket-protocol": WS_SUBPROTOCOL },
    });
    return upgraded
      ? undefined
      : new Response("The WebSocket upgrade failed", { status: 400 });
  };

  const close: WorkerGateway["close"] = async () => {
    closing ??= (async () => {
      closed = true;
      await Promise.allSettled(workers.map((worker) => worker.close()));
      for (const queue of queues.values()) {
        queue.close();
      }
      attachedTo?.getBunWebsocket()?.removeRouteHandler(pattern);
    })();
    await closing;
  };

  return {
    router,
    basePath,
    get info() {
      return Object.freeze({
        basePath,
        bindings,
        keys: Object.freeze([...kids]),
        closed,
        queues: Object.freeze(
          Object.fromEntries(
            [...queues].map(([name, queue]) => [
              name,
              Object.freeze({ path: queue.path, sockets: queue.sockets }),
            ]),
          ),
        ),
      });
    },
    attach,
    upgrade,
    handler,
    close,
  };
}
