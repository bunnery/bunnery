/**
 * The worker's side of the `sse` binding: a session over plain HTTP/1.1,
 * for a target given `binding: "sse"` (`../../remote/protocol/sse-session.ts`
 * has the wire rules).
 *
 * The facet's first `send` is the session's `hello`: it goes as the body of
 * `POST ?session=open`, and the event stream that answers it carries every
 * frame the executor sends, the `welcome` first. Every later frame goes in a
 * signed `POST ?session=<sid>`, one request at a time; frames sent while one
 * is on its way wait and go together, one per line, so they can never
 * overtake each other. A `send` resolves once the frame is queued: the
 * session's outbox keeps it until the executor acknowledges it, and a `POST`
 * that fails ends the channel, for the session to resume on a new one and
 * send again what was not acknowledged.
 *
 * A `POST` answered `409 SESSION_ELSEWHERE` reached another instance than
 * the one holding the stream. That ends the channel with the code, after
 * telling the transport, which gives the binding up for `http-stream`.
 *
 * Internal. Bun only.
 */

import type {
  DuplexSession,
  ExecuteFacet,
  ExecuteOpenContext,
  TransportClose,
} from "../../provider/execute";
import { ProviderError } from "../../provider/errors";
import { SSE_CONTENT_TYPE } from "../../remote/protocol/http-stream";
import { readSse } from "../../remote/protocol/sse";
import type { FrameRoute } from "../../remote/protocol/sse-session";
import {
  readFrameRoute,
  SESSION_OPEN,
  SESSION_QUERY,
  sessionOfWelcome,
} from "../../remote/protocol/sse-session";

/** The largest frame either side sends: the executor's welcome narrows it. 16 MiB. */
export const SSE_MAX_FRAME_BYTES = 16 * 1024 * 1024;

/** No session limit of its own: a session outlives any attempt. Held at 24 h. */
export const SSE_MAX_DURATION_MS = 86_400_000;

/** The bytes a channel may hold queued before `send` waits: 1 MiB. */
const MAX_QUEUED_BYTES = 1_048_576;

/** How long one `POST` may take before the channel is given up, in ms. */
const POST_TIMEOUT_MS = 15_000;

/** The codes a refused open is closed with, so the session reads the refusal. */
const OPEN_REFUSALS: ReadonlySet<string> = new Set([
  "SIGNATURE_INVALID",
  "SIGNATURE_TIMESTAMP",
  "REPLAYED",
  "UNSUPPORTED_PROTOCOL",
]);

/** What the facet needs from the target, which holds the key. */
export interface SseFacetOptions {
  /**
   * The headers of one signed request: the target's own, the protocol's,
   * a fresh id and its signature, over `body` (the open's `hello`) or, with
   * `sid`, over the session `POST`'s signed base.
   */
  readonly sign: (
    body: Uint8Array,
    sid: string | undefined,
  ) => Promise<Record<string, string>>;
  /** Whether an answer's signature verifies: a `409` is trusted only then. */
  readonly verify: (body: string, header: string | null) => Promise<boolean>;
  /** Told once a session's request reached another instance, before its channel ends. */
  readonly elsewhere: (reason: string) => void;
}

/** A secret-free label: the URL without its query. */
function labelOf(url: URL): string {
  return `${url.protocol}//${url.host}${url.pathname}`;
}

/** The URL of one session request. */
function sessionUrl(base: string, value: string): string {
  const url = new URL(base);
  url.searchParams.set(SESSION_QUERY, value);
  return url.href;
}

/** A transport error made to read as a sentence. */
function readErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A parsed problem document's `code`, or `""`. */
function readCode(value: unknown): string {
  return typeof value === "object" &&
    value !== null &&
    "code" in value &&
    typeof value.code === "string"
    ? value.code
    : "";
}

/** The problem code of an answer, when it is a problem document. */
async function problemCode(response: Response): Promise<{
  code: string;
  text: string;
}> {
  const text = await response.text().catch(() => "");
  try {
    return { code: readCode(JSON.parse(text)), text };
  } catch {
    return { code: "", text };
  }
}

/** One session channel: the event stream in, queued `POST`s out. */
class SseDuplex {
  readonly label: string;
  readonly closed: Promise<TransportClose>;
  /** The executor's frames, as the stream delivers them. */
  readonly #items: Uint8Array[] = [];
  #wake: (() => void) | undefined;
  #settle!: (close: TransportClose) => void;
  /** Set once the channel has ended. */
  #ended = false;
  /** Aborts the stream and every request in flight. */
  readonly #abort = new AbortController();
  /** The session, once the welcome named it. */
  #sid: string | undefined;
  /** The hello's message, to read the session id with the welcome. */
  #hello: FrameRoute | undefined;
  /** Frames waiting for the next `POST`, with their total size. */
  #queue: Uint8Array[] = [];
  #queued = 0;
  /** Set while a `POST` is on its way. */
  #posting = false;
  /** Senders waiting for the queue to drain below its bound. */
  #room: (() => void)[] = [];
  /** Set once the open has been sent. */
  #opened = false;
  readonly #ctx: ExecuteOpenContext;
  readonly #options: SseFacetOptions;
  readonly #url: string;

  constructor(ctx: ExecuteOpenContext, options: SseFacetOptions) {
    this.#ctx = ctx;
    this.#options = options;
    this.#url = ctx.endpoint.url;
    this.label = ctx.endpoint.label ?? labelOf(new URL(ctx.endpoint.url));
    this.closed = new Promise((resolve) => {
      this.#settle = resolve;
    });
    ctx.signal.addEventListener("abort", () => this.#end(false, "aborted"), {
      once: true,
    });
  }

  /** Ends the channel once. */
  #end(clean: boolean, reason?: string, code?: string): void {
    if (this.#ended) {
      return;
    }
    this.#ended = true;
    this.#abort.abort();
    this.#wake?.();
    for (const wake of this.#room.splice(0)) {
      wake();
    }
    this.#settle({
      clean,
      ...(code === undefined ? {} : { code }),
      ...(reason === undefined ? {} : { reason }),
    });
  }

  readonly send = async (frame: Uint8Array): Promise<void> => {
    if (this.#ended) {
      throw new Error(`the session's channel to ${this.label} is closed`);
    }
    if (!this.#opened) {
      this.#opened = true;
      await this.#open(frame);
      return;
    }
    while (this.#queued >= MAX_QUEUED_BYTES && !this.#ended) {
      await new Promise<void>((resolve) => this.#room.push(resolve));
    }
    if (this.#ended) {
      throw new Error(`the session's channel to ${this.label} is closed`);
    }
    this.#queue.push(frame);
    this.#queued += frame.byteLength + 1;
    if (!this.#posting && this.#sid !== undefined) {
      void this.#flush();
    }
  };

  /** Sends the open, the `hello` as its body, and starts reading its stream. */
  async #open(hello: Uint8Array): Promise<void> {
    this.#hello = readFrameRoute(new TextDecoder().decode(hello));
    // Informative, as an event stream's client would send it: the session
    // layer resumes from the hello's own resume.received, which is signed;
    // this header is not, and the executor does not act on it.
    const lastEventId = this.#hello?.resumeReceived;
    let response: Response;
    try {
      response = await this.#ctx.fetch(sessionUrl(this.#url, SESSION_OPEN), {
        method: "POST",
        headers: {
          ...(await this.#options.sign(hello, undefined)),
          accept: SSE_CONTENT_TYPE,
          "content-type": "text/plain; charset=utf-8",
          ...(lastEventId === undefined
            ? {}
            : { "last-event-id": String(lastEventId) }),
        },
        body: hello,
        redirect: "manual",
        signal: this.#abort.signal,
      });
    } catch (error) {
      this.#end(false, `the session did not open: ${readErrorMessage(error)}`);
      return;
    }
    if (response.status !== 200) {
      const { code } = await problemCode(response);
      // The session layer reads the refusal from the close's reason, as it
      // does a WebSocket's. An executor that answers the open as any POST
      // (no sse-session feature) refuses it as an operation it lacks.
      this.#end(
        false,
        OPEN_REFUSALS.has(code)
          ? code
          : response.status === 400 ||
              response.status === 404 ||
              response.status === 405
            ? "UNSUPPORTED_OP"
            : `the open was answered ${response.status}${code === "" ? "" : ` ${code}`}`,
      );
      return;
    }
    if (response.body === null) {
      this.#end(false, "the open was answered with no stream");
      return;
    }
    void this.#read(response.body);
  }

  /** Reads the event stream until it ends: each event's data is one frame. */
  async #read(body: ReadableStream<Uint8Array>): Promise<void> {
    const encoder = new TextEncoder();
    try {
      for await (const item of readSse(body, {
        maxEventLength: SSE_MAX_FRAME_BYTES,
      })) {
        if (this.#ended) {
          return;
        }
        if (item.kind !== "event" || item.data.length === 0) {
          continue;
        }
        if (this.#sid === undefined) {
          this.#sid = sessionOfWelcome(this.#hello, readFrameRoute(item.data));
        }
        this.#items.push(encoder.encode(item.data));
        this.#wake?.();
        if (this.#sid !== undefined && !this.#posting && this.#queued > 0) {
          void this.#flush();
        }
      }
      this.#end(false, "the event stream ended");
    } catch (error) {
      this.#end(
        false,
        `reading the event stream failed: ${readErrorMessage(error)}`,
      );
    }
  }

  /** Posts what is queued, one request at a time, until nothing is. */
  async #flush(): Promise<void> {
    if (this.#posting) {
      return;
    }
    this.#posting = true;
    try {
      while (!this.#ended && this.#queue.length > 0) {
        const frames = this.#queue;
        this.#queue = [];
        this.#queued = 0;
        for (const wake of this.#room.splice(0)) {
          wake();
        }
        await this.#post(frames);
      }
    } finally {
      this.#posting = false;
    }
  }

  /** One `POST` of `frames`, one per line; a failure ends the channel. */
  async #post(frames: readonly Uint8Array[]): Promise<void> {
    const sid = this.#sid!;
    let size = frames.length - 1;
    for (const frame of frames) {
      size += frame.byteLength;
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const frame of frames) {
      if (offset > 0) {
        body[offset - 1] = 0x0a;
      }
      body.set(frame, offset);
      offset += frame.byteLength + 1;
    }
    let response: Response;
    try {
      response = await this.#ctx.fetch(sessionUrl(this.#url, sid), {
        method: "POST",
        headers: {
          ...(await this.#options.sign(body, sid)),
          "content-type": "text/plain; charset=utf-8",
        },
        body,
        redirect: "manual",
        signal: AbortSignal.any([
          this.#abort.signal,
          AbortSignal.timeout(POST_TIMEOUT_MS),
        ]),
      });
    } catch (error) {
      this.#end(false, `a session request failed: ${readErrorMessage(error)}`);
      return;
    }
    if (response.status === 204 || response.status === 200) {
      await response.body?.cancel().catch(() => {});
      return;
    }
    const { code, text } = await problemCode(response);
    if (
      response.status === 409 &&
      code === "SESSION_ELSEWHERE" &&
      (await this.#options.verify(
        text,
        response.headers.get("bun-jobs-signature"),
      ))
    ) {
      const reason = `a request of its session reached another instance of the executor at ${this.label} (SESSION_ELSEWHERE)`;
      this.#options.elsewhere(reason);
      this.#end(false, "SESSION_ELSEWHERE", "SESSION_ELSEWHERE");
      return;
    }
    this.#end(
      false,
      `a session request was answered ${response.status}${code === "" ? "" : ` ${code}`}`,
    );
  }

  /** The executor's frames, in order, until the channel ends. */
  async *frames(): AsyncGenerator<Uint8Array> {
    for (;;) {
      const next = this.#items.shift();
      if (next !== undefined) {
        yield next;
      } else if (this.#ended) {
        return;
      } else {
        await new Promise<void>((resolve) => {
          this.#wake = resolve;
        });
        this.#wake = undefined;
      }
    }
  }

  readonly close = async (close?: {
    readonly code?: number | string;
    readonly reason?: string;
  }): Promise<void> => {
    this.#end(
      true,
      close?.reason,
      close?.code === undefined ? undefined : String(close.code),
    );
  };

  readonly bufferedBytes = (): number => this.#queued;
}

/**
 * Builds the facet. Opt-in only, through the target's `binding: "sse"`: the
 * sessions are held in one executor process, so a host with several
 * instances answers `409` and the worker falls back to `http-stream`.
 */
export function sseFacet(options: SseFacetOptions): ExecuteFacet {
  return {
    capabilities: {
      binding: "sse",
      shape: "session",
      direction: "forward",
      streaming: true,
      duplex: true,
      ordered: true,
      reliable: true,
      flowControl: true,
      maxFrameBytes: SSE_MAX_FRAME_BYTES,
      maxMessageBytes: SSE_MAX_FRAME_BYTES,
      encoding: "text",
      // https:, or http: to a loopback address: the URL rules allow nothing else.
      confidential: true,
      // A new stream to the same URL reaches the same executor when one
      // instance serves it.
      resumable: true,
      maxDurationMs: SSE_MAX_DURATION_MS,
    },
    open: async (ctx): Promise<DuplexSession> => {
      if (ctx.signal.aborted) {
        throw ctx.signal.reason;
      }
      let url: URL;
      try {
        url = new URL(ctx.endpoint.url);
      } catch (error) {
        throw new ProviderError(
          `the endpoint ${ctx.endpoint.url} is not a URL`,
          "misconfigured",
          { cause: error },
        );
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new ProviderError(
          `the sse binding takes an https: url, not ${url.protocol}`,
          "misconfigured",
        );
      }
      const duplex = new SseDuplex(ctx, options);
      return {
        label: duplex.label,
        send: duplex.send,
        frames: duplex.frames(),
        closed: duplex.closed,
        close: duplex.close,
        bufferedBytes: duplex.bufferedBytes,
      };
    },
  };
}
