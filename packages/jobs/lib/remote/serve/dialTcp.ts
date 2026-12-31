/**
 * `dialTcp`: a remote executor that dials out to a worker listening over
 * TCP, TLS or a Unix socket (binding `tcp-reverse`), for an executor with
 * no inbound path. One connection carries one session, binary frames
 * behind a 4-byte length exactly as on `tcp`. The worker's side is a
 * target `listen` on `tcp+tls:`, `tcp:` or `unix:`, or `tcpListen`.
 *
 * Bun only: it uses `Bun.connect`, and `Bun.serve` for the health port.
 */

import type { TcpTlsOptions } from "../../providers/tcp/facet";
import type { TcpEndpoint } from "../../providers/tcp/socket";
import type { RemoteExecutor } from "../executor/types";
import type { DialConnection, RemoteDialer } from "./dialer";
import { dialTcpChannel } from "../../providers/tcp/facet";
import {
  parseTcpUrl,
  TCP_MAX_BUFFERED_BYTES,
  TCP_MAX_FRAME_BYTES,
} from "../../providers/tcp/socket";
import { ConfigError } from "../../shared/errors";
import { createDialer, readDialerSettings } from "./dialer";

/** The function's name, in errors and logs. */
const FN = "dialTcp()";

/** The keys {@link dialTcp} takes. */
const KEYS: ReadonlySet<string> = new Set([
  "url",
  "name",
  "tls",
  "sessions",
  "healthPort",
  "abandonAfterMs",
  "maxBufferedBytes",
  "maxFrameBytes",
]);

/** The smallest byte bound: a frame of the protocol's own must fit. */
const MIN_BYTES = 65_536;

/** Options for {@link dialTcp}. */
export interface DialTcpOptions {
  /**
   * The worker's address: `tcp+tls://host:port` (TLS), `tcp://host:port`
   * (plain TCP: every frame after the handshake is sealed with AES-256-GCM,
   * unless the host is a loopback one) or `unix:///path`. A port left out
   * is 7443.
   */
  url: string;
  /** The name the `hello` carries, matched against the worker's `listen.executors`. Default: the executor's own name. */
  name?: string;
  /**
   * TLS settings, for a `tcp+tls:` URL only: a private CA to trust (`ca`),
   * the name to verify (`serverName`, default the URL's host), and a client
   * certificate (`cert` with `key`) for a worker that asks for one.
   */
  tls?: TcpTlsOptions;
  /** How many sessions to keep open to the worker, from 1 to 64. Default 1. */
  sessions?: number;
  /** A port for an HTTP server answering `/healthz`, and `/readyz` with `200` only while a session is connected. `0` lets the system choose. Unset, none. */
  healthPort?: number;
  /** How long a dropped session is held for a resume before it is given up, in ms, from 1 s to 1 h. Default 60 s. */
  abandonAfterMs?: number;
  /** The most bytes one connection queues for the network before its session is ended. Default 4 MiB (`4_194_304`), at least 64 KiB. */
  maxBufferedBytes?: number;
  /** The largest frame accepted from the worker, in bytes; a longer length closes the connection. Default 16 MiB (`16_777_216`), at least 64 KiB. */
  maxFrameBytes?: number;
}

/** A byte bound, or a `ConfigError`. */
function readBytes(
  value: unknown,
  key: string,
  fallback: number,
  max: number,
): number {
  if (value === undefined) {
    return fallback;
  }
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < MIN_BYTES ||
    value > max
  ) {
    throw new ConfigError(
      `${FN}: ${key} must be a whole number of bytes from ${MIN_BYTES} to ${max}, not ${JSON.stringify(value)}`,
    );
  }
  return value;
}

/** The keys `tls` takes. */
const TLS_KEYS = ["ca", "serverName", "cert", "key"];

/** Whether a value is unset, or a non-empty PEM string. */
function isPem(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === "string" && value !== "");
}

/** Whether a value is a non-empty string. */
function isPemText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/** Whether a value is a dial's `tls`: PEM strings, with `cert` and `key` together. */
function isDialTls(value: unknown): value is TcpTlsOptions {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  if (Object.keys(value).some((key) => !TLS_KEYS.includes(key))) {
    return false;
  }
  const ca = "ca" in value ? value.ca : undefined;
  const cert = "cert" in value ? value.cert : undefined;
  const key = "key" in value ? value.key : undefined;
  return (
    (isPem(ca) ||
      (Array.isArray(ca) && ca.length > 0 && ca.every(isPemText))) &&
    isPem("serverName" in value ? value.serverName : undefined) &&
    isPem(cert) &&
    isPem(key) &&
    (cert === undefined) === (key === undefined)
  );
}

/** Checks `tls`, or a `ConfigError` naming what is wrong. */
function readTls(
  tls: unknown,
  endpoint: TcpEndpoint,
): TcpTlsOptions | undefined {
  if (tls === undefined) {
    return undefined;
  }
  if (!isDialTls(tls)) {
    throw new ConfigError(
      `${FN}: tls must be { ca?, serverName?, cert?, key? }, PEM strings, with cert and key together`,
    );
  }
  if (endpoint.scheme !== "tcp+tls") {
    throw new ConfigError(
      `${FN}: tls is for a tcp+tls: url, not ${endpoint.scheme}:`,
    );
  }
  const { ca, serverName, cert, key } = tls;
  return Object.freeze({
    ...(ca === undefined ? {} : { ca: typeof ca === "string" ? ca : [...ca] }),
    ...(serverName === undefined ? {} : { serverName }),
    ...(cert === undefined || key === undefined ? {} : { cert, key }),
  });
}

/** The endpoint an address names, or a `ConfigError`. */
function readEndpoint(address: unknown): TcpEndpoint {
  if (typeof address !== "string" || !URL.canParse(address)) {
    throw new ConfigError(
      `${FN}: url must be the worker's address, e.g. "tcp+tls://worker.internal:7443", not ${JSON.stringify(address)}`,
    );
  }
  const parsed = parseTcpUrl(address);
  if (!parsed.ok) {
    throw new ConfigError(`${FN}: url: ${parsed.reason}`);
  }
  return parsed.endpoint;
}

/**
 * Dials a worker that listens for executors over TCP, TLS or a Unix
 * socket, and keeps `sessions` sessions open there. The executor sends its
 * signed `hello` on each connection; the worker pushes attempts down the
 * sessions it accepts. A dropped connection is dialled again and its
 * session resumed: first at the worker's own address (`listen.advertise`),
 * then at `url`. A worker that refuses the executor (an unlisted name, the
 * wrong secret) is dialled again only after 30 s, and the refusal is
 * logged with its code. `stop()` drains the executor as `executor.drain()`
 * does, for good: a drained executor opens no new session, so dial again
 * with a fresh one. `stop(true)` cuts the connections.
 *
 * ```ts
 * import { createRemoteExecutor } from "@bunnery/jobs/remote";
 * import { dialTcp } from "@bunnery/jobs/remote/serve";
 *
 * const executor = createRemoteExecutor({ secret: process.env.BUN_JOBS_SECRET!, handlers });
 * const dialer = dialTcp(executor, { url: "tcp+tls://worker.internal:7443", name: "media-executor" });
 * process.on("SIGTERM", () => void dialer.stop());
 * ```
 *
 * @throws {ConfigError} for an unusable option, before anything is dialled.
 */
export function dialTcp(
  executor: RemoteExecutor,
  options: DialTcpOptions,
): RemoteDialer {
  if (options === null || typeof options !== "object") {
    throw new ConfigError(`${FN}: options must be an object with a url`);
  }
  for (const key of Object.keys(options)) {
    if (!KEYS.has(key)) {
      throw new ConfigError(
        `${FN} does not take ${key}: it takes url, name, tls, sessions, healthPort, abandonAfterMs, maxBufferedBytes and maxFrameBytes`,
      );
    }
  }
  const shared = readEndpoint(options.url);
  const tls = readTls(options.tls, shared);
  const maxBufferedBytes = readBytes(
    options.maxBufferedBytes,
    "maxBufferedBytes",
    TCP_MAX_BUFFERED_BYTES,
    Number.MAX_SAFE_INTEGER,
  );
  const maxFrameBytes = readBytes(
    options.maxFrameBytes,
    "maxFrameBytes",
    TCP_MAX_FRAME_BYTES,
    0xff_ff_ff_ff,
  );
  const settings = readDialerSettings(options, FN);
  const label = (address: string): string => {
    const parsed = parseTcpUrl(address);
    return parsed.ok ? parsed.endpoint.label : "an address that is not tcp";
  };
  const connect = async (
    address: string,
    signal: AbortSignal,
  ): Promise<DialConnection> => {
    const parsed = parseTcpUrl(address);
    if (!parsed.ok) {
      throw new Error(`not a tcp address: ${parsed.reason}`);
    }
    const endpoint = parsed.endpoint;
    // The worker's own address (`welcome.resumeAt`) takes the same TLS
    // settings as the shared one, on the same scheme.
    const channel = await dialTcpChannel(
      endpoint,
      endpoint.scheme === "tcp+tls" ? tls : undefined,
      { signal },
      maxBufferedBytes,
      maxFrameBytes,
    );
    return {
      io: {
        capabilities: {
          encoding: "binary",
          maxFrameBytes,
          confidential: endpoint.confidential,
        },
        label: endpoint.label,
        send: (frame) => channel.send(frame),
        frames: channel.frames,
        close: () => channel.close(),
      },
      // TCP carries no close code: a refusal travels as a signed frame,
      // which the executor's dial reads.
      closed: channel.closed.then(() => ({})),
    };
  };
  return createDialer(executor, {
    fn: FN,
    url: new URL(options.url),
    label,
    connect,
    ...settings,
  });
}
