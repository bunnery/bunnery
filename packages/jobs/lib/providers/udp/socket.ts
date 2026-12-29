/**
 * What both ends of the experimental `udp` binding share: the `udp:` URL,
 * the inbox a socket's datagrams wait in, and the binding's limits. The
 * reliability (acknowledgements, retransmission, the window, fragments) is
 * the session's, in `lib/remote/protocol/session.ts`; this carries
 * datagrams only.
 */

import {
  DATAGRAM_BYTES,
  DATAGRAM_BYTES_MAX,
  DATAGRAM_MESSAGE_BYTES,
  DATAGRAM_MESSAGE_BYTES_MAX,
  DATAGRAM_RECEIVE_AHEAD,
  DATAGRAM_WINDOW,
} from "../../remote/protocol/datagram";

/**
 * Sends one datagram on an unconnected `Bun.udpSocket`, where a failure is
 * loss, which the sessions repair: told to `lost`, never thrown.
 *
 * A gone peer's ICMP port-unreachable, still pending on the socket, fails
 * the next send whoever it is for, and that failure clears it
 * (oven-sh/bun#51866): so the datagram goes once more, and a second failure
 * is that datagram lost.
 */
export function sendDatagram(
  socket: {
    send: (data: Uint8Array, port: number, address: string) => boolean;
  },
  data: Uint8Array,
  port: number,
  address: string,
  lost: (error: Error) => void,
): void {
  try {
    socket.send(data, port, address);
  } catch {
    try {
      socket.send(data, port, address);
    } catch (error) {
      lost(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

/** The port a `udp:` URL without one names. */
export const UDP_DEFAULT_PORT = 7443;

/** The longest one attempt may take on the `udp` binding: a day, as on `tcp`. */
export const UDP_MAX_DURATION_MS = 86_400_000;

/** The defaults and ceilings of the datagram options. */
export const UDP_LIMITS = Object.freeze({
  maxDatagramBytes: DATAGRAM_BYTES,
  maxDatagramBytesMax: DATAGRAM_BYTES_MAX,
  maxMessageBytes: DATAGRAM_MESSAGE_BYTES,
  maxMessageBytesMax: DATAGRAM_MESSAGE_BYTES_MAX,
  window: DATAGRAM_WINDOW,
  windowMax: DATAGRAM_RECEIVE_AHEAD,
});

/** Where a `udp:` URL points. */
export interface UdpEndpoint {
  /** The host, as written (a name, or an address without brackets). */
  readonly hostname: string;
  /** The port, 7443 when the URL has none. */
  readonly port: number;
  /** `udp://host:port`, for the Workers page and logs. */
  readonly label: string;
}

/**
 * Reads a `udp://host:port` URL: no credentials, path, query or fragment;
 * the port 7443 when it has none.
 */
export function parseUdpUrl(
  value: string | URL,
): { ok: true; endpoint: UdpEndpoint } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = typeof value === "string" ? new URL(value) : value;
  } catch {
    return { ok: false, reason: `not a URL: ${JSON.stringify(String(value))}` };
  }
  if (url.protocol !== "udp:") {
    return {
      ok: false,
      reason: `the scheme must be udp:, not ${url.protocol}`,
    };
  }
  if (url.username !== "" || url.password !== "") {
    return { ok: false, reason: "it must not carry credentials" };
  }
  if (url.search !== "" || url.hash !== "") {
    return { ok: false, reason: "it takes no query or fragment" };
  }
  if (url.hostname === "") {
    return { ok: false, reason: "a udp: URL needs a host" };
  }
  if (url.pathname !== "" && url.pathname !== "/") {
    return {
      ok: false,
      reason: `a udp: URL has no path: udp://${url.host}`,
    };
  }
  const port = url.port === "" ? UDP_DEFAULT_PORT : Number(url.port);
  return {
    ok: true,
    endpoint: {
      hostname: url.hostname.replace(/^\[(.*)\]$/, "$1"),
      port,
      label: `udp://${url.hostname}:${port}`,
    },
  };
}

/** Whether a URL is a `udp:` one. */
export function isUdpUrl(url: URL): boolean {
  return url.protocol === "udp:";
}

/**
 * Checks the datagram options both ends take, returning the first problem
 * as a sentence, or `undefined`.
 */
export function datagramOptionsProblem(options: object): string | undefined {
  return (
    checkWhole(
      "maxDatagramBytes",
      "maxDatagramBytes" in options ? options.maxDatagramBytes : undefined,
      DATAGRAM_BYTES,
      DATAGRAM_BYTES_MAX,
    ) ??
    checkWhole(
      "maxMessageBytes",
      "maxMessageBytes" in options ? options.maxMessageBytes : undefined,
      1024,
      DATAGRAM_MESSAGE_BYTES_MAX,
    ) ??
    checkWhole(
      "window",
      "window" in options ? options.window : undefined,
      1,
      DATAGRAM_RECEIVE_AHEAD,
    )
  );
}

/** The datagram options a config gives, once {@link datagramOptionsProblem} passed it. */
export interface DatagramOptions {
  /** The largest datagram, header and tag included. */
  readonly maxDatagramBytes?: number;
  /** The largest message, once its fragments are joined. */
  readonly maxMessageBytes?: number;
  /** The fragments in flight before an acknowledgement, at most. */
  readonly window?: number;
}

/** A number, or `undefined` for anything else. */
function readNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

/** The datagram options of a config, each left out when unset. */
export function readDatagramOptions(options: object): DatagramOptions {
  const datagram = readNumber(
    "maxDatagramBytes" in options ? options.maxDatagramBytes : undefined,
  );
  const message = readNumber(
    "maxMessageBytes" in options ? options.maxMessageBytes : undefined,
  );
  const window = readNumber("window" in options ? options.window : undefined);
  return {
    ...(datagram === undefined ? {} : { maxDatagramBytes: datagram }),
    ...(message === undefined ? {} : { maxMessageBytes: message }),
    ...(window === undefined ? {} : { window }),
  };
}

/** Why an option is not a whole number from `min` to `max`, or `undefined` when it is, or unset. */
function checkWhole(
  name: string,
  value: unknown,
  min: number,
  max: number,
): string | undefined {
  return value === undefined ||
    (typeof value === "number" &&
      Number.isInteger(value) &&
      value >= min &&
      value <= max)
    ? undefined
    : `${name} must be a whole number from ${min} to ${max}`;
}

/** The most datagrams an inbox holds for a slow reader before it drops new ones. */
const INBOX_DATAGRAMS = 4096;

/**
 * The datagrams one session's socket received, waiting for its reader. A
 * reader that falls behind loses the newest: on UDP that is loss like any
 * other, which the session's retransmission repairs.
 */
export class DatagramInbox implements AsyncIterable<Uint8Array> {
  /** Datagrams not yet read. */
  readonly #items: Uint8Array[] = [];
  /** The reader waiting for the next one. */
  #waiting: ((result: IteratorResult<Uint8Array>) => void) | undefined;
  /** Set once the session has ended. */
  #ended = false;
  /** Datagrams dropped because the reader was behind. */
  dropped = 0;

  /** Adds one datagram. */
  push(datagram: Uint8Array): void {
    if (this.#ended) {
      return;
    }
    const waiting = this.#waiting;
    if (waiting !== undefined) {
      this.#waiting = undefined;
      waiting({ value: datagram, done: false });
      return;
    }
    if (this.#items.length >= INBOX_DATAGRAMS) {
      this.dropped += 1;
      return;
    }
    this.#items.push(datagram);
  }

  /** Ends the inbox: the reader gets what is held, then the end. */
  end(): void {
    this.#ended = true;
    const waiting = this.#waiting;
    if (waiting !== undefined && this.#items.length === 0) {
      this.#waiting = undefined;
      waiting({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    return {
      next: () => {
        const item = this.#items.shift();
        if (item !== undefined) {
          return Promise.resolve({ value: item, done: false });
        }
        if (this.#ended) {
          return Promise.resolve({ value: undefined, done: true });
        }
        return new Promise((resolve) => {
          this.#waiting = resolve;
        });
      },
      return: () => {
        this.end();
        this.#items.length = 0;
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}
