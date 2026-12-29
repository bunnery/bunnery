/**
 * The executor's side of the `sse` binding: a session whose frames to the
 * worker go as one event stream, the answer to `POST ?session=open`, and
 * whose frames from the worker arrive as signed `POST ?session=<sid>`s
 * (`../protocol/sse-session.ts`).
 *
 * The sessions live in this process's memory, by session id: a `POST` that
 * reaches another instance than the one holding the stream is answered
 * `409 SESSION_ELSEWHERE`. So the binding needs one long-lived instance, or
 * routing that sends every request of a session to the same one.
 *
 * Internal; browser-safe: Web APIs only.
 */

import type { RemoteProblemCode } from "../constants";
import type { RemoteNonceStore } from "../nonce";
import type { HmacSha256 } from "../mac";
import type { RemoteSecret } from "../signing";
import type { Signer } from "./http";
import type { ExecutorSession, ExecutorSessionIO } from "./types";
import { RemoteMessageTooLargeError } from "../../shared/errors";
import { REMOTE_HEADERS, WORKER_PROTOCOL_VERSION } from "../constants";
import { SSE_CONTENT_TYPE, STREAM_HEADERS } from "../protocol/http-stream";
import {
  readFrameRoute,
  SESSION_STREAM_OPENING,
  sessionEvent,
  sessionOfWelcome,
  sessionSignedBase,
} from "../protocol/sse-session";
import { REMOTE_ID_PATTERN, verifyEnvelopeWith } from "../signing";
import { problem, readBounded } from "./http";

/** What the host needs from its executor. */
export interface SseSessionHostOptions {
  /** The MAC implementation. */
  readonly mac: HmacSha256;
  /** The executor's secret. */
  readonly secret: RemoteSecret;
  /** The executor's nonce cache: a session `POST` is single-use as any is. */
  readonly nonces: RemoteNonceStore;
  /** The largest body a request may carry, in bytes. */
  readonly maxBodyBytes: number;
  /** The most bytes a stream may hold unread before a send waits. */
  readonly maxBufferedBytes: number;
  /** How long a session whose stream dropped stays routable, for a resume, in ms. */
  readonly retentionMs: number;
  /** Serves one session over a channel. */
  readonly accept: (io: ExecutorSessionIO) => ExecutorSession;
}

/** The status each refusal of a `hello` is answered with. */
const REFUSED_STATUS = {
  SIGNATURE_MISSING: 401,
  SIGNATURE_INVALID: 401,
  SIGNATURE_TIMESTAMP: 401,
  REPLAYED: 401,
  UNSUPPORTED_PROTOCOL: 400,
  VALIDATION: 400,
  DRAINING: 503,
} as const satisfies Readonly<Partial<Record<RemoteProblemCode, number>>>;

/** A code {@link REFUSED_STATUS} answers. */
type RefusedCode = keyof typeof REFUSED_STATUS;

/** Whether a session's close code is one a refused open answers with. */
function isRefusedCode(code: string): code is RefusedCode {
  return Object.hasOwn(REFUSED_STATUS, code);
}

/** The text decoder, made once. */
const decoder = new TextDecoder();
/** The text encoder, made once. */
const encoder = new TextEncoder();

/** One event stream and the frames the worker posts into it. */
class SseChannel {
  /** Frames posted and not yet read. */
  readonly #items: Uint8Array[] = [];
  /** The reader waiting for the next frame, if one is. */
  #wake: (() => void) | undefined;
  /** The writer waiting for the worker to read, if one is. */
  #room: (() => void) | undefined;
  /** The stream's controller, once it starts. */
  #controller!: ReadableStreamDefaultController<Uint8Array>;
  /** Set once the stream or the session has ended. */
  ended = false;
  /** The session this stream carries, once its `welcome` named it. */
  sid: string | undefined;
  /** The event stream the open is answered with. */
  readonly stream: ReadableStream<Uint8Array>;

  constructor(
    /** The most bytes the stream holds unread before a send waits. */
    limit: number,
    /** Told once the worker stops reading: the stream was cancelled. */
    onGone: () => void,
  ) {
    this.stream = new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          this.#controller = controller;
          // At once, so the answer's headers go before the welcome is ready.
          controller.enqueue(encoder.encode(SESSION_STREAM_OPENING));
        },
        pull: () => {
          this.#room?.();
        },
        cancel: () => {
          this.end();
          onGone();
        },
      },
      { highWaterMark: limit, size: (chunk) => chunk?.byteLength ?? 0 },
    );
  }

  /** Queues one posted frame for the session. */
  push(frame: Uint8Array): void {
    if (!this.ended) {
      this.#items.push(frame);
      this.#wake?.();
    }
  }

  /** Writes one event, waiting while the worker has not read what is queued. */
  async write(text: string): Promise<void> {
    while (
      !this.ended &&
      this.#controller.desiredSize !== null &&
      this.#controller.desiredSize <= 0
    ) {
      await new Promise<void>((resolve) => {
        this.#room = resolve;
      });
      this.#room = undefined;
    }
    if (this.ended) {
      throw new Error("The session's event stream has ended");
    }
    this.#controller.enqueue(encoder.encode(text));
  }

  /** Ends the stream and the frames: the reader sees what is left, then the end. */
  end(): void {
    if (this.ended) {
      return;
    }
    this.ended = true;
    try {
      this.#controller.close();
    } catch {
      // Cancelled already.
    }
    this.#wake?.();
    this.#room?.();
  }

  /** The posted frames, in order, until the end. */
  async *frames(first: Uint8Array): AsyncGenerator<Uint8Array> {
    yield first;
    for (;;) {
      const next = this.#items.shift();
      if (next !== undefined) {
        yield next;
      } else if (this.ended) {
        return;
      } else {
        await new Promise<void>((resolve) => {
          this.#wake = resolve;
        });
        this.#wake = undefined;
      }
    }
  }
}

/** A frame's `seq` field, read from its line: the event's id. */
function seqOf(line: string): number {
  const start = line.indexOf(" ") + 1;
  const end = line.indexOf(" ", start);
  const seq = Number(line.slice(start, end));
  return Number.isSafeInteger(seq) ? seq : 0;
}

/** The host: opens sessions over event streams and routes posted frames by session id. */
export interface SseSessionHost {
  /** Answers `POST ?session=open`. */
  readonly open: (request: Request) => Promise<Response>;
  /** Answers `POST ?session=<sid>`. */
  readonly post: (request: Request, sid: string) => Promise<Response>;
}

/** Builds the host over an executor's session core. */
export function createSseSessionHost(
  options: SseSessionHostOptions,
): SseSessionHost {
  const { mac, secret, nonces, maxBodyBytes } = options;
  /** The streams by session id: what a posted frame is routed by. */
  const channels = new Map<string, SseChannel>();

  /** Reads a bounded body, or the `413` it is answered with. */
  const read = async (request: Request): Promise<Uint8Array | Response> => {
    try {
      return await readBounded(request, maxBodyBytes);
    } catch (error) {
      if (error instanceof RemoteMessageTooLargeError) {
        return await problem(
          413,
          "TOO_LARGE",
          {
            detail: error.message,
            context: { bytes: error.bytes, max: error.max },
          },
          null,
        );
      }
      throw error;
    }
  };

  /** Verifies a signature over `body`, or answers the `401`. */
  const verify = async (
    request: Request,
    body: Uint8Array,
  ): Promise<Signer | Response> => {
    const verified = await verifyEnvelopeWith(
      mac,
      body,
      request.headers.get(REMOTE_HEADERS.signature),
      { direction: "request", secret, nonces },
    );
    if (!verified.ok) {
      return await problem(
        401,
        verified.code,
        {
          detail: verified.detail,
          ...(verified.skewMs === undefined
            ? {}
            : { context: { skewMs: verified.skewMs } }),
        },
        null,
      );
    }
    const id = request.headers.get(REMOTE_HEADERS.id);
    return {
      mac,
      secret,
      id: id !== null && REMOTE_ID_PATTERN.test(id) ? id : null,
    };
  };

  const open = async (request: Request): Promise<Response> => {
    const raw = await read(request);
    if (raw instanceof Response) {
      return raw;
    }
    // Signed as any POST is, over its body: the hello frame.
    const signer = await verify(request, raw);
    if (signer instanceof Response) {
      return signer;
    }
    let line = decoder.decode(raw);
    if (line.endsWith("\n")) {
      line = line.slice(0, line.endsWith("\r\n") ? -2 : -1);
    }
    if (line.length === 0 || line.includes("\n") || line.includes("\r")) {
      return await problem(
        400,
        "VALIDATION",
        { detail: "A session opens with one frame: the hello" },
        signer,
      );
    }
    const hello = readFrameRoute(line);
    /** Settles with the first thing the session does: send its welcome, or refuse. */
    let first!: (
      outcome: { sent: true } | { sent: false; code?: string },
    ) => void;
    const began = new Promise<{ sent: true } | { sent: false; code?: string }>(
      (resolve) => {
        first = resolve;
      },
    );
    const channel: SseChannel = new SseChannel(options.maxBufferedBytes, () => {
      // The worker stopped reading: the session waits for a resume, so a
      // late post is still routed here, until the session could no longer
      // be resumed.
      const timer = setTimeout(() => {
        if (
          channel.sid !== undefined &&
          channels.get(channel.sid) === channel
        ) {
          channels.delete(channel.sid);
        }
      }, options.retentionMs);
      timer.unref?.();
    });
    request.signal?.addEventListener("abort", () => channel.end(), {
      once: true,
    });
    const io: ExecutorSessionIO = {
      capabilities: { encoding: "text" },
      label: "sse session",
      send: async (frame) => {
        const text = decoder.decode(frame);
        if (channel.sid === undefined) {
          // The welcome: it names the session that posts are routed by.
          const sid = sessionOfWelcome(hello, readFrameRoute(text));
          if (sid !== undefined) {
            channel.sid = sid;
            channels.set(sid, channel);
          }
          first({ sent: true });
        }
        await channel.write(sessionEvent(seqOf(text), text));
      },
      frames: channel.frames(encoder.encode(line)),
      close: async (close) => {
        first({
          sent: false,
          ...(close?.reason === undefined ? {} : { code: close.reason }),
        });
        channel.end();
        if (
          channel.sid !== undefined &&
          channels.get(channel.sid) === channel
        ) {
          channels.delete(channel.sid);
        }
      },
    };
    options.accept(io);
    const outcome = await began;
    if (!outcome.sent) {
      const said = outcome.code ?? "VALIDATION";
      const code: RefusedCode = isRefusedCode(said) ? said : "VALIDATION";
      return await problem(
        REFUSED_STATUS[code],
        code,
        { detail: `The session's hello was refused (${said})` },
        signer,
      );
    }
    return new Response(channel.stream, {
      status: 200,
      headers: {
        "content-type": SSE_CONTENT_TYPE,
        ...STREAM_HEADERS,
        [REMOTE_HEADERS.protocol]: String(WORKER_PROTOCOL_VERSION),
      },
    });
  };

  const post = async (request: Request, sid: string): Promise<Response> => {
    const raw = await read(request);
    if (raw instanceof Response) {
      return raw;
    }
    // Signed over the session's id and the frames, so neither can be changed.
    const signer = await verify(request, sessionSignedBase(sid, raw));
    if (signer instanceof Response) {
      return signer;
    }
    const channel = channels.get(sid);
    if (channel === undefined) {
      return await problem(
        409,
        "SESSION_ELSEWHERE",
        {
          detail:
            "This instance does not hold that session: the request reached another instance than the one serving its event stream",
        },
        signer,
      );
    }
    // One frame per line; a CR before the LF is dropped.
    let start = 0;
    while (start < raw.byteLength) {
      const found = raw.indexOf(0x0a, start);
      const stop = found < 0 ? raw.byteLength : found;
      const end = stop > start && raw[stop - 1] === 0x0d ? stop - 1 : stop;
      if (end > start) {
        channel.push(raw.subarray(start, end));
      }
      start = stop + 1;
    }
    return new Response(null, {
      status: 204,
      headers: {
        "cache-control": "no-store",
        [REMOTE_HEADERS.protocol]: String(WORKER_PROTOCOL_VERSION),
      },
    });
  };

  return { open, post };
}
