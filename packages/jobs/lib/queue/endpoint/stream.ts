/**
 * Reading a streamed invoke on the worker's side (the `http-stream` binding):
 * the frames of one response, each verified before anything acts on it.
 *
 * {@link readInvokeStream} reads SSE or NDJSON, verifies each frame's MAC
 * under the invoke's id as the executor's (`dir` `e`), admits it through the
 * sequence window, validates its message, and hands it to the stream's jobs.
 * It decides nothing about the attempt: it reports how the stream ended,
 * and the target decides what follows (settle, re-attach, ask `status`,
 * send again).
 *
 * - **First frame.** The first event must verify. One that does not is a
 *   path or a key problem, not noise: the stream is refused.
 * - **Later frames.** A frame that does not verify is dropped and counted;
 *   {@link MAX_BAD_FRAMES} in a row refuse the stream.
 * - **Order.** A duplicate is dropped; a gap cuts the stream, since frames
 *   are missing and only a re-attach from the last one delivered can fill it.
 *
 * Internal. Bun only through the MAC it is given.
 */

import type { JsonValue } from "@bunnery/common/contract";
import type { HmacSha256 } from "../../remote/mac";
import type { StreamFormat } from "../../remote/protocol/http-stream";
import type {
  AcceptedMessage,
  LogMessage,
  ProgressMessage,
  RemoteOutcome,
} from "../../remote/types";
import { SseParser } from "@bunnery/common/sse";
import { decodeTextFrame } from "../../remote/protocol/frame";
import { TextFrameWindow } from "../../remote/protocol/sequence";
import { parseRemoteMessage } from "../../remote/schemas";

/** Frames in a row that may fail verification before the stream is refused. */
export const MAX_BAD_FRAMES = 3;

/** The longest frame accepted from a stream, in bytes. */
export const MAX_FRAME_BYTES = 16 * 1024 * 1024;

/** What one job of a stream hears. */
export interface StreamJob {
  /** The fence it was sent with: an outcome for another is not its own. */
  readonly fence: string;
  /** The executor has started it (`duplicate`: joined one already running). */
  accepted: (message: AcceptedMessage) => void;
  /** A progress value, newest first by `pseq`. */
  progress: (message: ProgressMessage) => Promise<void>;
  /** A log line. */
  log: (message: LogMessage) => Promise<void>;
  /** Its outcome: a result, a failure, or a rejection. */
  outcome: (outcome: RemoteOutcome) => void;
  /**
   * The executor confirmed it and then left it out of its heartbeats for
   * `attemptSilenceMs`: it may have lost it. Called once.
   */
  silent?: () => void;
  /** A run's message from the executor. Only a session carries one. */
  message?: (data: JsonValue) => void;
  /**
   * A run's invoke went out on a session: `post` sends the run a message on
   * it. Only a session calls it.
   */
  opened?: (post: <TMessage>(data: TMessage) => boolean) => void;
}

/** How a stream ended. */
export type StreamEnd =
  | {
      /** `close` `COMPLETE`: the executor sent everything it had. */
      kind: "complete";
    }
  | {
      /** `close` with another code: the executor ended it early. */
      kind: "closed";
      /** The close's code (`DRAINING`, `INTERNAL`, …). */
      code: string;
      /** Its wait before sending again, in ms. */
      retryAfterMs?: number;
    }
  | {
      /** It ended, or failed, without a `close`: frames may be missing. */
      kind: "cut";
      /** What happened, for the log. */
      reason: string;
    }
  | {
      /** Its frames do not verify: the key, or something on the way. */
      kind: "refused";
      /** What happened, for the alert. */
      reason: string;
    };

/** What {@link readInvokeStream} needs. */
export interface ReadStreamOptions {
  /** The invoke's id: every frame's `sid`. */
  sid: string;
  /** The secret's keys, as UTF-8; any of them verifies. */
  keys: readonly Uint8Array[];
  /** The MAC implementation. */
  mac: HmacSha256;
  /** How the response is framed. */
  format: StreamFormat;
  /** The stream's jobs, by id. */
  jobs: ReadonlyMap<string, StreamJob>;
  /**
   * The window frames are admitted through: a fresh one for a new stream,
   * the same one again for a re-attach, so it continues from the last frame
   * delivered.
   */
  window: TextFrameWindow;
  /** Called with each verified frame's arrival, epoch ms: the executor answers. */
  heard?: (op: string, at: number) => void;
  /**
   * How long nothing may arrive before the stream counts as cut, in ms.
   * Unset, it waits as long as the response does.
   */
  livenessTimeoutMs?: number;
  /** How long a confirmed job may be missing from the heartbeats, in ms. Unset, never. */
  attemptSilenceMs?: number;
}

/** The lines of a body: each SSE event's data, or each NDJSON line. */
async function* frameLines(
  reader: {
    /** The next chunk, or the end. */
    read: () => Promise<{ done: boolean; value?: Uint8Array }>;
  },
  format: StreamFormat,
): AsyncGenerator<string, void, undefined> {
  const body = {
    async *[Symbol.asyncIterator]() {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || value === undefined) {
          return;
        }
        yield value;
      }
    },
  };
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const parser =
    format === "sse"
      ? new SseParser({ maxEventLength: MAX_FRAME_BYTES })
      : undefined;
  let rest = "";
  for await (const chunk of body) {
    const text = decoder.decode(chunk, { stream: true });
    if (parser !== undefined) {
      for (const item of parser.push(text)) {
        if (item.kind === "event") {
          yield item.data;
        }
      }
      continue;
    }
    rest += text;
    if (rest.length > MAX_FRAME_BYTES) {
      throw new RangeError(`A frame is over ${MAX_FRAME_BYTES} characters`);
    }
    let end = rest.indexOf("\n");
    while (end !== -1) {
      const line = rest.slice(0, end).replace(/\r$/, "");
      rest = rest.slice(end + 1);
      if (line.length > 0) {
        yield line;
      }
      end = rest.indexOf("\n");
    }
  }
  const tail = decoder.decode();
  if (parser === undefined && (rest + tail).trim().length > 0) {
    yield (rest + tail).replace(/\r$/, "");
  }
}

/**
 * Reads one streamed response to its end, applying each verified frame to
 * the job it names. Resolves with how the stream ended; never rejects for
 * what the executor sent (a read error is a cut).
 */
export async function readInvokeStream(
  response: Response,
  options: ReadStreamOptions,
): Promise<StreamEnd> {
  const { jobs, window } = options;
  const body = response.body;
  if (body === null) {
    return { kind: "cut", reason: "the stream has no body" };
  }
  /** Each job's newest progress applied, by `pseq`. */
  const pseqs = new Map<string, number>();
  let bad = 0;
  let first = window.delivered === 0;
  const reader = body.getReader();
  /** Set when nothing arrived for `livenessTimeoutMs`: the reader was cancelled for it. */
  let quiet = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** (Re)starts the liveness clock: called as each frame arrives. */
  const arm = (): void => {
    const limit = options.livenessTimeoutMs;
    if (limit === undefined) {
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      quiet = true;
      void reader.cancel().catch(() => {});
    }, limit);
  };
  /** When each confirmed job was last known to run there: its `accepted`, then each heartbeat listing it. */
  const listed = new Map<string, number>();
  /** Tells the jobs missing from the heartbeats too long, once each. */
  const checkSilence = (now: number): void => {
    const limit = options.attemptSilenceMs;
    if (limit === undefined) {
      return;
    }
    for (const [id, at] of listed) {
      if (now - at >= limit) {
        listed.delete(id);
        jobs.get(id)?.silent?.();
      }
    }
  };
  arm();
  try {
    for await (const line of frameLines(reader, options.format)) {
      arm();
      const decoded = await decodeTextFrame(line, {
        keys: options.keys,
        sid: options.sid,
        dir: "e",
        maxBytes: MAX_FRAME_BYTES,
        mac: options.mac,
      });
      if (!decoded.ok) {
        bad += 1;
        if (first || bad >= MAX_BAD_FRAMES) {
          await reader.cancel().catch(() => {});
          return {
            kind: "refused",
            reason: `its stream's frames do not verify (${decoded.reason}: ${decoded.detail}): the two sides do not share the key, or something on the way changed the stream`,
          };
        }
        continue;
      }
      bad = 0;
      first = false;
      const verdict = window.admit(decoded.frame);
      if (verdict.verdict === "duplicate") {
        continue;
      }
      if (verdict.verdict === "gap") {
        await reader.cancel().catch(() => {});
        return {
          kind: "cut",
          reason: `frame ${verdict.expected} is missing (frame ${verdict.received} came next)`,
        };
      }
      const parsed = parseRemoteMessage(decoded.frame.message);
      options.heard?.(decoded.frame.message.op, Date.now());
      if (!parsed.ok) {
        // Authentic but not a message this side reads: ignored, as an
        // unknown field would be.
        continue;
      }
      const message = parsed.value;
      switch (message.op) {
        case "accepted": {
          const job = jobs.get(message.job);
          if (job !== undefined && message.fence === job.fence) {
            listed.set(message.job, Date.now());
            job.accepted(message);
          }
          break;
        }
        case "progress": {
          const job = jobs.get(message.job);
          const last = pseqs.get(message.job) ?? 0;
          if (job !== undefined && message.pseq > last) {
            pseqs.set(message.job, message.pseq);
            await job.progress(message);
          }
          break;
        }
        case "log": {
          const job = jobs.get(message.job);
          if (job !== undefined) {
            await job.log(message);
          }
          break;
        }
        case "result":
        case "fail":
        case "rejected": {
          const job = jobs.get(message.job);
          if (
            job !== undefined &&
            (message.fence === undefined || message.fence === job.fence)
          ) {
            listed.delete(message.job);
            job.outcome(message);
          }
          break;
        }
        case "close": {
          await reader.cancel().catch(() => {});
          return message.code === "COMPLETE"
            ? { kind: "complete" }
            : {
                kind: "closed",
                code: message.code,
                ...(message.retryAfterMs === undefined
                  ? {}
                  : { retryAfterMs: message.retryAfterMs }),
              };
        }
        case "heartbeat": {
          const now = Date.now();
          for (const running of message.running) {
            if (listed.has(running.job)) {
              listed.set(running.job, now);
            }
          }
          break;
        }
        default:
          // `problem` and the rest: heard, nothing to apply here.
          break;
      }
      checkSilence(Date.now());
    }
  } catch (error) {
    return quiet
      ? quietEnd(options.livenessTimeoutMs)
      : {
          kind: "cut",
          reason: `reading it failed: ${error instanceof Error ? error.message : String(error)}`,
        };
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
  }
  return quiet
    ? quietEnd(options.livenessTimeoutMs)
    : { kind: "cut", reason: "it ended without a close" };
}

/** The end of a stream that went quiet for the liveness timeout. */
function quietEnd(limit: number | undefined): StreamEnd {
  return {
    kind: "cut",
    reason: `nothing arrived on it for ${limit}ms, though the executor sends a heartbeat more often`,
  };
}

/** How far apart, at most, frames that a path held arrive, in ms. */
export const HELD_WITHIN_MS = 20;

/**
 * Whether a canary's frames were held on the way: its `progress` frames and
 * its `result` arrived within {@link HELD_WITHIN_MS} of one another, though
 * the executor sent them `stepMs` apart. Needs at least two progress frames;
 * with fewer the answer is `false`.
 */
export function heldTogether(progress: number[], result: number): boolean {
  if (progress.length < 2) {
    return false;
  }
  const all = [...progress, result];
  return Math.max(...all) - Math.min(...all) <= HELD_WITHIN_MS;
}

export { TextFrameWindow };
