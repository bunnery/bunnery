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
export function datagramOptionsProblem(options: {
  readonly maxDatagramBytes?: unknown;
  readonly maxMessageBytes?: unknown;
  readonly window?: unknown;
}): string | undefined {
  const whole = (
    name: string,
    value: unknown,
    min: number,
    max: number,
  ): string | undefined =>
    value === undefined ||
    (typeof value === "number" &&
      Number.isInteger(value) &&
      value >= min &&
      value <= max)
      ? undefined
      : `${name} must be a whole number from ${min} to ${max}`;
  return (
    whole(
      "maxDatagramBytes",
      options.maxDatagramBytes,
      DATAGRAM_BYTES,
      DATAGRAM_BYTES_MAX,
    ) ??
    whole(
      "maxMessageBytes",
      options.maxMessageBytes,
      1024,
      DATAGRAM_MESSAGE_BYTES_MAX,
    ) ??
    whole("window", options.window, 1, DATAGRAM_RECEIVE_AHEAD)
  );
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
