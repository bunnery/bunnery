/**
 * `dialWebSocket`: a remote executor that dials out to a remote worker
 * listening for executors over WebSockets (`ws-reverse`), for an executor
 * with no inbound path. Part of `./remote/serve`.
 */

import type { ExecutorSessionIO, RemoteExecutor } from "../executor/types";
import type { DialClose, DialConnection, RemoteDialer } from "./dialer";
import { ConfigError } from "../../shared/errors";
import {
  Inbox,
  WS_MAX_BUFFERED_BYTES,
  WS_MAX_FRAME_BYTES,
  wsUrlProblem,
} from "../../providers/ws/facet";
import { WS_CLOSE, WS_SUBPROTOCOL } from "../../providers/ws/protocol";
import { createDialer, dialerSettingsOf } from "./dialer";

/** Options for {@link dialWebSocket}. */
export interface DialWebSocketOptions {
  /**
   * The worker's address, as its `listen` names it: `wss://host/path`;
   * `ws:` only to a loopback address; `ws+unix:///path/to.sock` on the same
   * machine. Several workers may share it behind a load balancer.
   */
  url: string;
  /**
   * The name the executor gives itself in each session's `hello`, which a
   * worker with an `executors` list checks (`EXECUTOR_UNKNOWN`, close
   * `4403`, otherwise). Defaults to the executor's own `name`.
   */
  name?: string;
  /** How the worker's certificate is checked, for `wss:`; and a client certificate, for mutual TLS. */
  tls?: {
    /** PEM certificate(s) to trust instead of the system's store: a private CA, or the worker's own certificate. */
    ca?: string | string[];
    /** The name the worker's certificate is checked against. Defaults to the URL's host. */
    serverName?: string;
    /** PEM client certificate, for a worker that asks for one. Needs `key`. */
    cert?: string;
    /** PEM private key for `cert`. Read it from the environment or a secret store; never commit one. */
    key?: string;
  };
  /**
   * Headers sent with every upgrade, for a platform's own authentication on
   * the way (an access proxy's token). The session itself is signed with
   * the shared secret whatever they say.
   */
  headers?: Record<string, string>;
  /**
   * How many sessions to keep open to the worker, each on its own socket,
   * from 1 to 64. Default 1. The worker counts the executor's capacity
   * once, however many it has: more sessions spread the frames, and keep the
   * executor reachable while one socket is redialled.
   */
  sessions?: number;
  /**
   * Serve `/healthz` and `/readyz` on this port, for the platform's probes.
   * `/readyz` answers `200` only while at least one session is connected
   * (and the executor is ready), `503` otherwise. Unset: no health server.
   */
  healthPort?: number;
  /**
   * How long a session whose socket dropped is held for a resume, in ms,
   * from 1000 to 3600000. Default 60000: a worker's default resume window of
   * 30 s, and 30 s more. Past it the session is given up, its outcomes kept
   * for the worker to ask about, and a new one is opened.
   */
  abandonAfterMs?: number;
}

/** How often a waiting send looks at the socket's buffer again, in ms. */
const DRAIN_POLL_MS = 5;

/** How long an upgrade may take before the dial fails, in ms. */
const OPEN_TIMEOUT_MS = 15_000;

/** Headers the dialler writes itself. */
const RESERVED_HEADERS: ReadonlySet<string> = new Set([
  "connection",
  "upgrade",
  "host",
]);

/** The protocol's code a close stands for, from its reason or its code. */
function closeCodeOf(code: number, reason: string): string | undefined {
  if (/^[A-Z][A-Z_]*$/.test(reason)) {
    return reason;
  }
  switch (code) {
    case WS_CLOSE.signature:
      return "SIGNATURE_INVALID";
    case WS_CLOSE.unknownExecutor:
      return "EXECUTOR_UNKNOWN";
    case WS_CLOSE.draining:
      return "DRAINING";
    case WS_CLOSE.protocol:
      return "VALIDATION";
    default:
      return undefined;
  }
}

/** A secret-free label: the URL without its query. */
function labelOf(address: string): string {
  try {
    const url = new URL(address);
    return url.protocol === "ws+unix:"
      ? `ws+unix://${url.pathname}`
      : `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return "an unreadable address";
  }
}

/** Checks the options, or a `ConfigError` naming what is wrong. */
function settingsOf(options: DialWebSocketOptions) {
  const fn = "dialWebSocket()";
  if (options === null || typeof options !== "object") {
    throw new ConfigError(`${fn}: options must be an object with a url`);
  }
  const known = new Set([
    "url",
    "name",
    "tls",
    "headers",
    "sessions",
    "healthPort",
    "abandonAfterMs",
  ]);
  for (const key of Object.keys(options)) {
    if (!known.has(key)) {
      throw new ConfigError(
        `${fn} does not take ${key}: it takes url, name, tls, headers, sessions, healthPort and abandonAfterMs`,
      );
    }
  }
  if (typeof options.url !== "string" || !URL.canParse(options.url)) {
    throw new ConfigError(
      `${fn}: url must be the worker's address, e.g. "wss://jobs.example.com/bun-jobs", not ${JSON.stringify(options.url)}`,
    );
  }
  const url = new URL(options.url);
  const problem = wsUrlProblem(url);
  if (problem !== undefined) {
    throw new ConfigError(`${fn}: ${problem}`);
  }
  const tls = options.tls;
  if (tls !== undefined) {
    const pem = (value: unknown): boolean =>
      value === undefined || (typeof value === "string" && value.length > 0);
    if (
      tls === null ||
      typeof tls !== "object" ||
      !(
        pem(tls.ca) ||
        (Array.isArray(tls.ca) &&
          tls.ca.length > 0 &&
          tls.ca.every((entry) => typeof entry === "string" && entry !== ""))
      ) ||
      !pem(tls.serverName) ||
      !pem(tls.cert) ||
      !pem(tls.key) ||
      (tls.cert === undefined) !== (tls.key === undefined)
    ) {
      throw new ConfigError(
        `${fn}: tls must be { ca?, serverName?, cert?, key? }, PEM strings, with cert and key together`,
      );
    }
    if (url.protocol !== "wss:") {
      throw new ConfigError(
        `${fn}: tls is for a wss: url, not ${url.protocol}`,
      );
    }
  }
  const headers: Record<string, string> = {};
  if (options.headers !== undefined) {
    if (
      options.headers === null ||
      typeof options.headers !== "object" ||
      Array.isArray(options.headers)
    ) {
      throw new ConfigError(
        `${fn}: headers must be an object of header names and values`,
      );
    }
    for (const [name, value] of Object.entries(options.headers)) {
      const lower = name.toLowerCase();
      if (RESERVED_HEADERS.has(lower) || lower.startsWith("sec-websocket-")) {
        throw new ConfigError(
          `${fn}: headers cannot set ${lower}: the dialler writes it`,
        );
      }
      if (typeof value !== "string") {
        throw new ConfigError(`${fn}: header ${lower} must be a string`);
      }
      headers[lower] = value;
    }
  }
  return {
    fn,
    url,
    headers,
    ...(tls === undefined ? {} : { tls }),
    ...dialerSettingsOf(options, fn),
  };
}

/** Opens one socket to `address`, and resolves the executor's side of it once the upgrade agrees the subprotocol. */
async function openSocket(
  address: string,
  signal: AbortSignal,
  settings: ReturnType<typeof settingsOf>,
): Promise<DialConnection> {
  const url = new URL(address);
  const problem = wsUrlProblem(url);
  if (problem !== undefined) {
    throw new Error(problem);
  }
  const label = labelOf(address);
  if (signal.aborted) {
    throw new Error("stopped");
  }
  // Bun's client takes headers, protocols and tls in a second argument
  // object, beyond the DOM's constructor.
  const ws = new WebSocket(url.href, {
    headers: settings.headers,
    protocols: [WS_SUBPROTOCOL],
    ...(settings.tls === undefined ? {} : { tls: settings.tls }),
  });
  const inbox = new Inbox();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let settle!: (close: DialClose) => void;
  const closed = new Promise<DialClose>((resolve) => {
    settle = resolve;
  });
  const state = { ended: false, failed: false };
  let failure: string | undefined;
  ws.addEventListener("message", (event) => {
    const data: unknown = event.data;
    if (typeof data === "string") {
      inbox.push(encoder.encode(data));
    } else {
      // The binding carries text: a binary message is the worker's error.
      ws.close(WS_CLOSE.protocol, "binary message");
    }
  });
  ws.addEventListener("error", (event) => {
    failure =
      event instanceof ErrorEvent && event.message.length > 0
        ? event.message
        : "error";
  });
  ws.addEventListener("close", (event) => {
    state.ended = true;
    inbox.end();
    const code = closeCodeOf(event.code, event.reason);
    settle(code === undefined ? {} : { code });
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`no upgrade within ${OPEN_TIMEOUT_MS}ms`));
    }, OPEN_TIMEOUT_MS);
    const abort = (): void => {
      clearTimeout(timer);
      ws.close();
      reject(new Error("stopped"));
    };
    signal.addEventListener("abort", abort, { once: true });
    ws.addEventListener(
      "open",
      () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        if (ws.protocol !== WS_SUBPROTOCOL) {
          ws.close(WS_CLOSE.protocol, "subprotocol");
          reject(
            new Error(
              `${label} did not agree the ${WS_SUBPROTOCOL} subprotocol: is a worker listening there?`,
            ),
          );
          return;
        }
        resolve();
      },
      { once: true },
    );
    void closed.then(() => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (ws.protocol === "" && !signal.aborted) {
        reject(new Error(failure ?? "the socket closed before it opened"));
      }
    });
  });

  let chain: Promise<void> = Promise.resolve();
  const io: ExecutorSessionIO = {
    capabilities: { encoding: "text", maxFrameBytes: WS_MAX_FRAME_BYTES },
    label: `ws-reverse ${label}`,
    send: (frame) => {
      // In call order: each send waits for the one before it.
      const sent = chain.then(async () => {
        // Bun's client has no drain event: its buffer is looked at again.
        while (!state.ended && ws.bufferedAmount > WS_MAX_BUFFERED_BYTES) {
          await Bun.sleep(DRAIN_POLL_MS);
        }
        if (state.failed || state.ended || ws.readyState !== WebSocket.OPEN) {
          throw new Error(`the WebSocket to ${label} is closed`);
        }
        try {
          ws.send(decoder.decode(frame));
        } catch (error) {
          // A frame that did not go has spent its place in the session's
          // sequence: nothing more may go on this socket, or the worker
          // would see a gap. The session resumes on another.
          state.failed = true;
          ws.close(WS_CLOSE.busy, "BUSY");
          throw error;
        }
      });
      chain = sent.catch(() => {});
      return sent;
    },
    frames: inbox.frames(),
    close: async (close) => {
      if (state.ended) {
        return;
      }
      const reason = close?.reason;
      ws.close(
        reason === undefined || reason === "COMPLETE"
          ? WS_CLOSE.complete
          : reason === "DRAINING"
            ? WS_CLOSE.draining
            : reason.startsWith("SIGNATURE_")
              ? WS_CLOSE.signature
              : WS_CLOSE.protocol,
        reason ?? "",
      );
      await closed;
    },
  };
  return { io, closed };
}

/**
 * Dials a remote worker that listens for executors over WebSockets, and
 * keeps the executor's sessions there: for an executor with no inbound
 * path (behind NAT, ingress off), which a worker cannot reach. The worker
 * names the address in its `listen`, and sends jobs down the sockets the
 * executor opened.
 *
 * Each session's `hello` is MAC'd with the executor's secret and carries
 * what the executor runs and its capacity; the worker answers `welcome`
 * and claims only what the executor has free. What it takes care of:
 *
 * - dialling again after a dropped socket, from 500 ms doubling to 30 s
 *   with jitter, and resuming the session where it stopped: the worker's
 *   own address first (when it gave one, behind a shared one), then the
 *   shared address;
 * - giving a session up after `abandonAfterMs`, its outcomes kept for the
 *   worker to ask about, and opening a new one;
 * - a refusal (`4403` for a name the worker does not accept, `4401` for the
 *   wrong key) logged as a warning, and dialled again only after 30 s;
 * - every `send()`, waiting for the socket to drain above 1 MiB;
 * - `/readyz` on `healthPort`, `200` only while connected.
 *
 * ```ts
 * import { createRemoteExecutor } from "@bunnery/jobs/remote";
 * import { dialWebSocket } from "@bunnery/jobs/remote/serve";
 *
 * const executor = createRemoteExecutor({ secret: process.env.BUN_JOBS_SECRET!, name: "gpu-1", handlers });
 * const dialer = dialWebSocket(executor, { url: "wss://jobs.example.com/bun-jobs", healthPort: 8080 });
 * process.on("SIGTERM", () => void dialer.stop());
 * ```
 *
 * @throws {ConfigError} for an unusable option, before anything is dialled.
 */
export function dialWebSocket(
  executor: RemoteExecutor,
  options: DialWebSocketOptions,
): RemoteDialer {
  const settings = settingsOf(options);
  return createDialer(executor, {
    ...settings,
    label: labelOf,
    connect: (address, signal) => openSocket(address, signal, settings),
  });
}
