/**
 * The `tcp` binding's stream framing, shared by both ends: the 8-byte
 * preface each side sends first, then a 4-byte big-endian length and one
 * binary frame, over and over. A reader that rebuilds frames from whatever
 * chunks the stream delivers, and a bounded outbound queue that writes what
 * the kernel takes and keeps the rest for `drain`, because a socket's
 * `write()` is unbuffered.
 *
 * Used by the gateway's facet (`tcpExecute`) and the executor's server
 * (`serveTcp`). Written against a structural socket, so it needs no
 * `bun` import.
 */

/** The preface each side sends before its first frame: `BJRP/1\r\n`. */
export const TCP_PREFACE: Uint8Array = new TextEncoder().encode("BJRP/1\r\n");

/** The ALPN protocol id, in the wire format TLS needs: a length byte, then the name. A plain string negotiates nothing. */
export const TCP_ALPN: Uint8Array = new Uint8Array([
  10,
  ...new TextEncoder().encode("bun-jobs/1"),
]);

/** The ALPN name as a socket reports it once negotiated. */
export const TCP_ALPN_NAME = "bun-jobs/1";

/** The port a `tcp:` or `tcp+tls:` URL without one means, and `serveTcp`'s default. */
export const TCP_DEFAULT_PORT = 7443;

/** The most a socket's outbound queue holds before `send` rejects: 4 MiB. */
export const TCP_MAX_BUFFERED_BYTES = 4 * 1024 * 1024;

/** The largest frame either side accepts by default: 16 MiB. */
export const TCP_MAX_FRAME_BYTES = 16 * 1024 * 1024;

/** The smallest frame there is: a header and a sealed frame's tag. */
const MIN_FRAME_BYTES = 48 + 16;

/** Host names that reach only this machine. */
const LOOPBACK_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|::1)$/i;

/** What the framing needs of a socket: Bun's TCP and TLS sockets have all of it. */
export interface FramingSocket {
  /** Writes what the kernel takes now; returns the bytes taken (`0` or less: none). */
  write: (data: Uint8Array) => number;
  /** Half-closes: sends FIN, keeps reading. */
  shutdown: () => void;
  /** Closes both directions. */
  end: () => void;
  /** Closes at once, dropping what is unsent. */
  terminate: () => void;
  /** Stops reading until `resume`. */
  pause: () => void;
  /** Reads again after `pause`. */
  resume: () => void;
}

/** A parsed `tcp+tls:`, `tcp:` or `unix:` endpoint. */
export interface TcpEndpoint {
  /** `tcp+tls`, `tcp` or `unix`. */
  scheme: "tcp+tls" | "tcp" | "unix";
  /** The host to dial, without brackets; unset for `unix`. */
  hostname?: string;
  /** The port; unset for `unix`. */
  port?: number;
  /** The socket's path, for `unix`. */
  path?: string;
  /** A secret-free label: the URL without its path or query. */
  label: string;
  /** Whether the channel is confidential by itself: TLS, a Unix socket, or loopback. */
  confidential: boolean;
}

/** Whether a host name or address reaches only this machine. */
export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOST.test(host);
}

/**
 * Reads a `tcp+tls://host:port`, `tcp://host:port` or `unix:///path` URL,
 * or says what is wrong with it. A missing port is 7443. No credentials,
 * query or fragment; a TCP URL has no path.
 */
export function parseTcpUrl(
  value: string | URL,
): { ok: true; endpoint: TcpEndpoint } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = typeof value === "string" ? new URL(value) : value;
  } catch {
    return { ok: false, reason: `not a URL: ${JSON.stringify(String(value))}` };
  }
  const scheme = url.protocol.slice(0, -1);
  if (scheme !== "tcp+tls" && scheme !== "tcp" && scheme !== "unix") {
    return {
      ok: false,
      reason: `the scheme must be tcp+tls:, tcp: or unix:, not ${url.protocol}`,
    };
  }
  if (url.username !== "" || url.password !== "") {
    return { ok: false, reason: "it must not carry credentials" };
  }
  if (url.search !== "" || url.hash !== "") {
    return { ok: false, reason: "it takes no query or fragment" };
  }
  if (scheme === "unix") {
    if (url.host !== "") {
      return {
        ok: false,
        reason: `a unix: URL names a path, unix:///run/executor.sock, not a host (${url.host})`,
      };
    }
    const path = decodeURIComponent(url.pathname);
    if (path.length <= 1 || path.includes("\0")) {
      return {
        ok: false,
        reason:
          "a unix: URL needs the socket's path, e.g. unix:///run/executor.sock",
      };
    }
    return {
      ok: true,
      endpoint: { scheme, path, label: `unix://${path}`, confidential: true },
    };
  }
  if (url.hostname === "") {
    return { ok: false, reason: `a ${scheme}: URL needs a host` };
  }
  if (url.pathname !== "" && url.pathname !== "/") {
    return {
      ok: false,
      reason: `a ${scheme}: URL has no path: ${scheme}://${url.host}`,
    };
  }
  const port = url.port === "" ? TCP_DEFAULT_PORT : Number(url.port);
  const hostname = url.hostname.replace(/^\[(.*)\]$/, "$1");
  return {
    ok: true,
    endpoint: {
      scheme,
      hostname,
      port,
      label: `${scheme}://${url.hostname}:${port}`,
      confidential: scheme === "tcp+tls" || isLoopbackHost(hostname),
    },
  };
}

/** Why a stream stopped making sense. */
export type FrameStreamError = "preface" | "too-large" | "too-small";

/**
 * Rebuilds frames from a stream's chunks: first the peer's preface, then
 * length and frame, repeated. A frame's bytes are copied once, into a
 * buffer of its announced length.
 */
export class FrameReader {
  /** The largest length accepted. */
  readonly #maxFrameBytes: number;
  /** Preface or length bytes read so far. */
  readonly #head = new Uint8Array(8);
  /** How many of `#head` are filled. */
  #headFilled = 0;
  /** Whether the preface has been read. */
  #prefaced = false;
  /** The frame being filled, once its length is known. */
  #body: Uint8Array | undefined;
  /** How much of `#body` is filled. */
  #bodyFilled = 0;
  /** Set once the stream is refused: nothing more is read. */
  failed: FrameStreamError | undefined;

  constructor(
    /** The largest frame length accepted, in bytes. */
    maxFrameBytes: number,
  ) {
    this.#maxFrameBytes = maxFrameBytes;
  }

  /**
   * Takes one chunk; returns the frames it completed, in order. After a
   * refusal (see `failed`) it returns what it completed before and
   * nothing more.
   */
  push(chunk: Uint8Array): Uint8Array[] {
    const frames: Uint8Array[] = [];
    let offset = 0;
    while (offset < chunk.length && this.failed === undefined) {
      if (this.#body !== undefined) {
        const take = Math.min(
          chunk.length - offset,
          this.#body.length - this.#bodyFilled,
        );
        this.#body.set(chunk.subarray(offset, offset + take), this.#bodyFilled);
        this.#bodyFilled += take;
        offset += take;
        if (this.#bodyFilled === this.#body.length) {
          frames.push(this.#body);
          this.#body = undefined;
          this.#bodyFilled = 0;
        }
        continue;
      }
      const want = this.#prefaced ? 4 : TCP_PREFACE.length;
      const take = Math.min(chunk.length - offset, want - this.#headFilled);
      this.#head.set(chunk.subarray(offset, offset + take), this.#headFilled);
      this.#headFilled += take;
      offset += take;
      if (this.#headFilled < want) {
        continue;
      }
      this.#headFilled = 0;
      if (!this.#prefaced) {
        for (let index = 0; index < TCP_PREFACE.length; index += 1) {
          if (this.#head[index] !== TCP_PREFACE[index]) {
            this.failed = "preface";
            return frames;
          }
        }
        this.#prefaced = true;
        continue;
      }
      const length =
        ((this.#head[0]! << 24) >>> 0) +
        ((this.#head[1]! << 16) | (this.#head[2]! << 8) | this.#head[3]!);
      if (length > this.#maxFrameBytes) {
        this.failed = "too-large";
        return frames;
      }
      if (length < MIN_FRAME_BYTES) {
        this.failed = "too-small";
        return frames;
      }
      this.#body = new Uint8Array(length);
    }
    return frames;
  }
}

/** Frames at most this size are copied behind their length in one write; larger ones go as two. */
const COALESCE_BYTES = 64 * 1024;

/**
 * A socket's outbound side: the preface, then each frame behind its length,
 * written as far as the kernel takes and queued for `drain` past that, up
 * to a bound.
 */
export class FrameWriter {
  /** The socket written to. */
  readonly #socket: FramingSocket;
  /** The most bytes queued before a frame is refused. */
  readonly #maxBufferedBytes: number;
  /** Bytes waiting for `drain`, in order. */
  readonly #queue: Uint8Array[] = [];
  /** Bytes in `#queue`. */
  #queued = 0;
  /** Set once the socket is gone: every send rejects. */
  #closed = false;
  /** Waiters for the queue to empty. */
  #flushed: (() => void)[] = [];

  constructor(
    /** The socket written to. */
    socket: FramingSocket,
    /** The most bytes queued before a frame is refused. */
    maxBufferedBytes: number,
  ) {
    this.#socket = socket;
    this.#maxBufferedBytes = maxBufferedBytes;
  }

  /** Bytes queued and not yet taken by the kernel. */
  get buffered(): number {
    return this.#queued;
  }

  /** Writes the preface: the first bytes on the stream. */
  preface(): void {
    this.#write(TCP_PREFACE);
  }

  /**
   * Writes one frame behind its length. Throws when the socket is gone.
   * When the queue would pass its bound, the connection is ended and it
   * throws: a session's frames are numbered, so one left out would leave a
   * gap the peer cannot get past, and the session is better ended at once
   * (its attempts are then asked about on a new one).
   */
  send(frame: Uint8Array): void {
    if (this.#closed) {
      throw new Error("the connection is closed");
    }
    const size = frame.length + 4;
    if (this.#queued + size > this.#maxBufferedBytes && this.#queued > 0) {
      const queued = this.#queued;
      this.close();
      this.#socket.terminate();
      throw new Error(
        `the connection's outbound queue is full (${queued} bytes waiting, at most ${this.#maxBufferedBytes}): the peer reads slower than frames are sent, so the connection is closed`,
      );
    }
    const length = new Uint8Array(4);
    new DataView(length.buffer).setUint32(0, frame.length);
    try {
      if (frame.length <= COALESCE_BYTES) {
        const whole = new Uint8Array(size);
        whole.set(length, 0);
        whole.set(frame, 4);
        this.#write(whole);
      } else {
        this.#write(length);
        this.#write(frame);
      }
    } catch (error) {
      // A write that threw may have left part of a frame on the stream, and
      // the frame has spent its place in the session's sequence: nothing more
      // may go on this connection. The session resumes on another.
      this.#fail();
      throw error;
    }
  }

  /** Writes what is queued, as the socket's `drain` handler. */
  drain(): void {
    while (this.#queue.length > 0 && !this.#closed) {
      const head = this.#queue[0]!;
      let taken: number;
      try {
        taken = this.#socket.write(head);
      } catch {
        // As in send(): the stream may hold part of a frame, so it ends.
        this.#fail();
        return;
      }
      if (taken >= head.length) {
        this.#queue.shift();
        this.#queued -= head.length;
        continue;
      }
      if (taken > 0) {
        this.#queue[0] = head.subarray(taken);
        this.#queued -= taken;
      }
      return;
    }
    if (this.#queue.length === 0) {
      const waiting = this.#flushed;
      this.#flushed = [];
      for (const resolve of waiting) {
        resolve();
      }
    }
  }

  /** Resolves once the queue is empty, or the socket gone. */
  flushed(): Promise<void> {
    if (this.#queue.length === 0 || this.#closed) {
      return Promise.resolve();
    }
    return new Promise((resolve) => this.#flushed.push(resolve));
  }

  /** Marks the socket gone: the queue is dropped, waiters released. */
  close(): void {
    this.#closed = true;
    this.#queue.length = 0;
    this.#queued = 0;
    const waiting = this.#flushed;
    this.#flushed = [];
    for (const resolve of waiting) {
      resolve();
    }
  }

  /** Ends the connection after a write that threw: closed here, cut at the socket. */
  #fail(): void {
    this.close();
    try {
      this.#socket.terminate();
    } catch {
      // Already gone.
    }
  }

  /** Writes now if nothing waits, else queues behind what does. */
  #write(bytes: Uint8Array): void {
    if (this.#queue.length === 0) {
      // Never write(buf, offset): Bun 1.4.2 throws on it. subarray instead.
      const taken = this.#socket.write(bytes);
      if (taken >= bytes.length) {
        return;
      }
      const rest = taken > 0 ? bytes.subarray(taken) : bytes;
      this.#queue.push(rest);
      this.#queued += rest.length;
      return;
    }
    this.#queue.push(bytes);
    this.#queued += bytes.length;
  }
}

/**
 * Frames as an async iterable, fed by a socket's `data` handler. Holds at
 * most `highWater` bytes before it pauses the socket, and resumes it once
 * the reader has taken them.
 */
export class FrameInbox implements AsyncIterable<Uint8Array> {
  /** Frames not yet read. */
  readonly #items: Uint8Array[] = [];
  /** Bytes in `#items`. */
  #bytes = 0;
  /** The reader waiting for the next frame. */
  #waiting: ((result: IteratorResult<Uint8Array>) => void) | undefined;
  /** Set once the stream has ended. */
  #ended = false;
  /** Whether the socket is paused for the reader. */
  #paused = false;
  /** The socket to pause and resume. */
  readonly #socket: Pick<FramingSocket, "pause" | "resume">;
  /** Bytes held before the socket is paused. */
  readonly #highWater: number;

  constructor(
    /** The socket to pause and resume. */
    socket: Pick<FramingSocket, "pause" | "resume">,
    /** Bytes held before the socket is paused. */
    highWater: number,
  ) {
    this.#socket = socket;
    this.#highWater = highWater;
  }

  /** Adds frames read from the stream. */
  push(frames: readonly Uint8Array[]): void {
    if (this.#ended) {
      return;
    }
    for (const frame of frames) {
      this.#items.push(frame);
      this.#bytes += frame.length;
    }
    if (!this.#paused && this.#bytes > this.#highWater) {
      this.#paused = true;
      this.#socket.pause();
    }
    this.#flush();
  }

  /** Ends the iteration once every held frame is read. */
  end(): void {
    this.#ended = true;
    this.#flush();
  }

  #flush(): void {
    if (this.#waiting === undefined) {
      return;
    }
    const item = this.#items.shift();
    if (item !== undefined) {
      this.#bytes -= item.length;
      if (this.#paused && this.#bytes <= this.#highWater / 2) {
        this.#paused = false;
        this.#socket.resume();
      }
      const waiting = this.#waiting;
      this.#waiting = undefined;
      waiting({ value: item, done: false });
    } else if (this.#ended) {
      const waiting = this.#waiting;
      this.#waiting = undefined;
      waiting({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    return {
      next: () =>
        new Promise((resolve) => {
          this.#waiting = resolve;
          this.#flush();
        }),
      return: async () => {
        this.#ended = true;
        this.#items.length = 0;
        this.#bytes = 0;
        if (this.#paused) {
          this.#paused = false;
          this.#socket.resume();
        }
        return { value: undefined, done: true };
      },
    };
  }
}
