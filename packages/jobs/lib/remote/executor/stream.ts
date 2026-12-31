/**
 * The executor's side of a streamed invoke: the frames written for one
 * invoke, kept for a while so a gateway whose stream was cut can ask for it
 * again from where it stopped (`Last-Event-ID`).
 *
 * One {@link StreamLog} per streamed invoke. Its frames are encoded and
 * MAC'd once, in order, and fanned out to every reader: the invoke's own
 * response and any re-attach. A reader that stops reading is cut once it has
 * {@link MAX_QUEUED_BYTES} queued, rather than buffering without bound; the
 * gateway then re-attaches. The attempts themselves never stop because a
 * reader went away: an executor keeps running an accepted attempt until its
 * deadline or a `cancel`.
 *
 * What is retained is bounded twice: {@link RETAINED_BYTES} of frames per
 * stream (the oldest dropped first, after which a re-attach from before them
 * is refused), and {@link LINGER_MS} after the stream ends.
 *
 * Internal; browser-safe.
 */

import type { HmacSha256 } from "../mac";
import type { FrameOp } from "../protocol/frame";
import type { StreamFormat } from "../protocol/http-stream";
import { encodeTextFrame } from "../protocol/frame";
import { streamChunk, streamOpening } from "../protocol/http-stream";

/** The most frame bytes one stream retains for re-attachment. */
export const RETAINED_BYTES = 1024 * 1024;

/** How long an ended stream stays available for re-attachment, in ms. */
export const LINGER_MS = 60_000;

/** The most streams retained at once; past it the oldest ended ones go first. */
export const MAX_STREAMS = 1024;

/** How much one reader may have queued and unread before it is cut, in bytes. */
export const MAX_QUEUED_BYTES = 8 * 1024 * 1024;

/** One encoded frame, as retained. */
interface Retained {
  /** Its `seq`. */
  seq: number;
  /** Its `op`. */
  op: string;
  /** The frame line. */
  line: string;
}

/** One reader of a stream. */
interface Reader {
  /** How it is framed. */
  format: StreamFormat;
  /** Where its bytes go; its `desiredSize` is minus the bytes queued and unread. */
  controller: ReadableStreamDefaultController<Uint8Array>;
}

/** The encoder every stream shares. */
const encoder = new TextEncoder();

/** What a {@link StreamLog} needs. */
export interface StreamLogOptions {
  /** The session id its frames are MAC'd with: the invoke's `id`. */
  sid: string;
  /** The signing key: the secret's first key, as UTF-8. */
  key: Uint8Array;
  /** The MAC implementation. */
  mac: HmacSha256;
}

/** The frames of one streamed invoke, and its readers. */
export class StreamLog {
  /** The session id: the invoke's `id`. */
  readonly sid: string;
  /** When it ended, epoch ms, or `undefined` while frames may still come. */
  endedAt: number | undefined;

  /** What the frames are MAC'd with. */
  readonly #options: StreamLogOptions;
  /** The last `seq` written. */
  #seq = 0;
  /** The frames retained, oldest first. */
  #frames: Retained[] = [];
  /** Their total length. */
  #bytes = 0;
  /** The highest `seq` no longer retained: `0` while every frame is. */
  #dropped = 0;
  /** Its readers. */
  readonly #readers = new Set<Reader>();
  /** The writes in order: each frame is encoded after the one before. */
  #chain: Promise<void> = Promise.resolve();

  constructor(options: StreamLogOptions) {
    this.sid = options.sid;
    this.#options = options;
  }

  /**
   * Writes one message as the next frame, to every reader. Resolves once it
   * is encoded and queued; writes after the stream has ended are dropped.
   */
  write<TMessage extends FrameOp>(message: TMessage): Promise<void> {
    this.#chain = this.#chain.then(async () => {
      if (this.endedAt !== undefined) {
        return;
      }
      const seq = this.#seq + 1;
      const line = await encodeTextFrame(message, {
        sid: this.sid,
        dir: "e",
        seq,
        ack: 0,
        key: this.#options.key,
        mac: this.#options.mac,
      });
      this.#seq = seq;
      this.#retain({ seq, op: message.op, line });
      for (const reader of this.#readers) {
        this.#send(reader, streamChunk(reader.format, seq, message.op, line));
      }
    });
    return this.#chain;
  }

  /** Ends the stream once every frame written so far is out; its readers' bodies end. */
  end(): Promise<void> {
    this.#chain = this.#chain.then(() => {
      if (this.endedAt !== undefined) {
        return;
      }
      this.endedAt = Date.now();
      for (const reader of this.#readers) {
        try {
          reader.controller.close();
        } catch {
          // Already cut or cancelled.
        }
      }
      this.#readers.clear();
    });
    return this.#chain;
  }

  /**
   * A body for one reader: the frames after `after` that are retained, then
   * the live ones until the end. `null` when frames after `after` have
   * already been dropped, or `after` is beyond the last frame written: the
   * reader cannot be given the stream without a gap.
   */
  open(format: StreamFormat, after = 0): ReadableStream<Uint8Array> | null {
    if (after > this.#seq || after < this.#dropped) {
      return null;
    }
    let reader: Reader | undefined;
    return new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          reader = { format, controller };
          const opening = streamOpening(format);
          if (opening.length > 0) {
            this.#send(reader, opening);
          }
          for (const frame of this.#frames) {
            if (frame.seq > after) {
              this.#send(
                reader,
                streamChunk(format, frame.seq, frame.op, frame.line),
              );
            }
          }
          if (this.endedAt !== undefined) {
            controller.close();
            return;
          }
          this.#readers.add(reader);
        },
        cancel: () => {
          if (reader !== undefined) {
            this.#readers.delete(reader);
          }
        },
      },
      { highWaterMark: 0, size: (chunk) => chunk?.byteLength ?? 0 },
    );
  }

  /** Queues one chunk for a reader, cutting it once it has too much unread. */
  #send(reader: Reader, text: string): void {
    const bytes = encoder.encode(text);
    const desired = reader.controller.desiredSize;
    if (desired !== null && -desired + bytes.byteLength > MAX_QUEUED_BYTES) {
      this.#readers.delete(reader);
      try {
        reader.controller.error(
          new Error("The reader stopped reading: its stream was cut"),
        );
      } catch {
        // Already closed.
      }
      return;
    }
    try {
      reader.controller.enqueue(bytes);
    } catch {
      this.#readers.delete(reader);
    }
  }

  /** Keeps a frame, dropping the oldest past {@link RETAINED_BYTES}. */
  #retain(frame: Retained): void {
    this.#frames.push(frame);
    this.#bytes += frame.line.length;
    while (this.#bytes > RETAINED_BYTES && this.#frames.length > 1) {
      const gone = this.#frames.shift()!;
      this.#bytes -= gone.line.length;
      this.#dropped = gone.seq;
    }
  }
}

/** The streams an executor retains, by invoke id. */
export class StreamRegistry {
  /** Every stream retained, in the order they were opened. */
  readonly #streams = new Map<string, StreamLog>();

  /** Retains a new stream, first letting go of expired ones. */
  add(log: StreamLog, now = Date.now()): void {
    this.#sweep(now);
    this.#streams.set(log.sid, log);
  }

  /** The stream with this invoke id, while it is retained. */
  get(sid: string, now = Date.now()): StreamLog | undefined {
    const log = this.#streams.get(sid);
    if (log?.endedAt !== undefined && now - log.endedAt > LINGER_MS) {
      this.#streams.delete(sid);
      return undefined;
    }
    return log;
  }

  /** Drops ended streams past their linger, then the oldest ended past the cap. */
  #sweep(now: number): void {
    for (const [sid, log] of this.#streams) {
      if (log.endedAt !== undefined && now - log.endedAt > LINGER_MS) {
        this.#streams.delete(sid);
      }
    }
    if (this.#streams.size < MAX_STREAMS) {
      return;
    }
    for (const [sid, log] of this.#streams) {
      if (this.#streams.size < MAX_STREAMS) {
        break;
      }
      if (log.endedAt !== undefined) {
        this.#streams.delete(sid);
      }
    }
  }
}
