/**
 * `dialUdp`, experimental: a remote executor that dials out to a worker
 * listening over UDP (binding `udp-reverse`), for an executor with no
 * inbound path. Each connection id carries one session, one sealed binary
 * frame per datagram, made reliable by the session exactly as on `udp`.
 * The worker's side is a target `listen` on `udp:`, or `udpListen`.
 *
 * Bun only: it uses `Bun.udpSocket` (or `node:dgram` when the receive
 * buffer is sized), and `Bun.serve` for the health port.
 */

import type { RemoteExecutor } from "../executor/types";
import type { DialConnection, RemoteDialer } from "./dialer";
import { dialUdpChannel } from "../../providers/udp/facet";
import {
  datagramOptionsProblem,
  parseUdpUrl,
  UDP_LIMITS,
} from "../../providers/udp/socket";
import type { UdpEndpoint } from "../../providers/udp/socket";
import { ConfigError } from "../../shared/errors";
import { readExecutorDialer } from "../executor/dial";
import type { WithDatagramLink } from "../protocol/datagram";
import { DATAGRAM_LINK, datagramLinkOf } from "../protocol/datagram";
import { createDialer, readDialerSettings } from "./dialer";

/** The function's name, in errors and logs. */
const FN = "dialUdp()";

/** The keys {@link dialUdp} takes. */
const KEYS: ReadonlySet<string> = new Set([
  "url",
  "name",
  "sessions",
  "healthPort",
  "abandonAfterMs",
  "maxDatagramBytes",
  "window",
  "recvBufferBytes",
]);

/** Options for {@link dialUdp}. */
export interface DialUdpOptions {
  /**
   * The worker's address: `udp://host:port`. A port left out is 7443.
   * Every frame after the handshake is sealed with AES-256-GCM, loopback
   * included.
   */
  url: string;
  /** The name the `hello` carries, matched against the worker's `executors`. Default: the executor's own name. */
  name?: string;
  /** How many sessions to keep open to the worker, from 1 to 64. Default 1. */
  sessions?: number;
  /**
   * A port for an HTTP server answering `/healthz`, and `/readyz` with
   * `200` only while a session is connected. `0` lets the system choose.
   * Unset, none: nothing dials in to an executor that dials out.
   */
  healthPort?: number;
  /** How long a dropped session is held for a resume before it is given up, in ms, from 1 s to 1 h. Default 60 s. */
  abandonAfterMs?: number;
  /**
   * The largest datagram it sends, header and tag included, from 1,200 to
   * 1,452. Default 1,200, which crosses any path that carries IPv6; there
   * is no path-MTU discovery.
   */
  maxDatagramBytes?: number;
  /** The most fragments in flight before an acknowledgement, from 1 to 256. Default 32. */
  window?: number;
  /**
   * The socket's receive buffer, in bytes, from 65536 to 2147483647. Set,
   * each connection's socket is `node:dgram`'s, whose `setRecvBufferSize`
   * sizes it (the kernel may cap it); unset, Bun's own UDP socket with the
   * system's default. Nothing changes on the wire.
   */
  recvBufferBytes?: number;
}

/** The endpoint an address names, or a `ConfigError`. */
function readEndpoint(address: unknown): UdpEndpoint {
  if (typeof address !== "string" || !URL.canParse(address)) {
    throw new ConfigError(
      `${FN}: url must be the worker's address, e.g. "udp://worker.internal:7443", not ${JSON.stringify(address)}`,
    );
  }
  const parsed = parseUdpUrl(address);
  if (!parsed.ok) {
    throw new ConfigError(`${FN}: url: ${parsed.reason}`);
  }
  return parsed.endpoint;
}

/**
 * Dials a worker that listens for executors over UDP, experimental, and
 * keeps `sessions` sessions open there. The executor sends its signed,
 * padded `hello` on a fresh connection id; the worker pushes attempts down
 * the sessions it accepts. A dropped session (a stateless reset, or frames
 * never acknowledged) is dialled again on a new connection id and resumed:
 * first at the worker's own address (`advertise`), then at `url`. A worker
 * that refuses the executor (an unlisted name, the wrong secret) is
 * dialled again only after 30 s, and the refusal is logged with its code.
 * `stop()` drains the executor as `executor.drain()` does, for good: a
 * drained executor opens no new session, so dial again with a fresh one.
 * `stop(true)` drops the sessions at once.
 *
 * The `hello` must fit one 1,200-byte datagram, so the executor's handler
 * names, features and capacity take about 1,120 bytes of JSON at most; a
 * larger one is refused at each dial, and logged.
 *
 * Experimental: tested on loopback only; its secure channel is this
 * package's own and wants review; no path-MTU discovery; no forward
 * secrecy.
 *
 * ```ts
 * import { createRemoteExecutor } from "@bunnery/jobs/remote";
 * import { dialUdp } from "@bunnery/jobs/remote/serve";
 *
 * const executor = createRemoteExecutor({ secret: process.env.BUN_JOBS_SECRET!, handlers });
 * const dialer = await dialUdp(executor, { url: "udp://worker.internal:7443", name: "media-executor" });
 * process.on("SIGTERM", () => void dialer.stop());
 * ```
 *
 * It returns a promise of the dialler, as `serveUdp` does, since a UDP
 * socket opens asynchronously; the sessions themselves open in the
 * background, and `connected` says when one is.
 *
 * @throws {ConfigError} for an unusable option, before anything is dialled.
 */
// Async by contract, as serveUdp is: a later version may open its socket
// before it resolves, and a refused option rejects rather than throws.
// eslint-disable-next-line @typescript-eslint/require-await
export async function dialUdp(
  executor: RemoteExecutor,
  options: DialUdpOptions,
): Promise<RemoteDialer> {
  if (options === null || typeof options !== "object") {
    throw new ConfigError(`${FN}: options must be an object with a url`);
  }
  for (const key of Object.keys(options)) {
    if (!KEYS.has(key)) {
      throw new ConfigError(
        `${FN} does not take ${key}: it takes url, name, sessions, healthPort, abandonAfterMs, maxDatagramBytes, window and recvBufferBytes`,
      );
    }
  }
  readEndpoint(options.url);
  const problem = datagramOptionsProblem({
    maxDatagramBytes: options.maxDatagramBytes,
    window: options.window,
  });
  if (problem !== undefined) {
    throw new ConfigError(`${FN}: ${problem}`);
  }
  const recvBufferBytes = options.recvBufferBytes;
  if (
    recvBufferBytes !== undefined &&
    (typeof recvBufferBytes !== "number" ||
      !Number.isInteger(recvBufferBytes) ||
      recvBufferBytes < 65_536 ||
      recvBufferBytes > 0x7f_ff_ff_ff)
  ) {
    throw new ConfigError(
      `${FN}: recvBufferBytes must be a whole number of bytes from 65536 to 2147483647, not ${JSON.stringify(recvBufferBytes)}`,
    );
  }
  const settings = readDialerSettings(options, FN);
  const label = (address: string): string => {
    const parsed = parseUdpUrl(address);
    return parsed.ok ? parsed.endpoint.label : "an address that is not udp";
  };
  const maxMessageBytes = UDP_LIMITS.maxMessageBytesMax;
  // Whether this dialer logged that the binding is experimental: once per
  // dialer, on its first connection, as serveUdp does once per server.
  let announced = false;
  const dial = {
    ...(options.maxDatagramBytes === undefined
      ? {}
      : { maxDatagramBytes: options.maxDatagramBytes }),
    maxMessageBytes,
    ...(options.window === undefined ? {} : { window: options.window }),
    ...(recvBufferBytes === undefined ? {} : { recvBufferBytes }),
    peer: "worker" as const,
  };
  const connect = async (
    address: string,
    signal: AbortSignal,
  ): Promise<DialConnection> => {
    const parsed = parseUdpUrl(address);
    if (!parsed.ok) {
      throw new Error(`not a udp address: ${parsed.reason}`);
    }
    const channel = await dialUdpChannel(parsed.endpoint, { signal }, dial);
    if (!announced) {
      announced = true;
      readExecutorDialer(executor)?.log(
        "info",
        "The udp-reverse binding is experimental: tested on loopback only, with a secure channel of its own that wants review, no path-MTU discovery and no forward secrecy",
      );
    }
    const io: WithDatagramLink<DialConnection["io"]> = {
      capabilities: {
        encoding: "binary",
        maxFrameBytes: maxMessageBytes,
        confidential: false,
      },
      label: parsed.endpoint.label,
      send: (frame) => channel.send(frame),
      frames: channel.frames,
      close: () => channel.close(),
      [DATAGRAM_LINK]: datagramLinkOf(channel)!,
    };
    return {
      io,
      // UDP carries no close code: a refusal travels as a signed frame,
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
