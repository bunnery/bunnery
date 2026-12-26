import type { EventName } from "../constants";
import type { EventWire, JobsApiAckRejection, JobsApiGapMessage } from "../ws";
import type { JobsLiveSnapshot, LiveHold, LiveHolderSpec } from "./client";

/** One item of `JobsLive.events()`: an event, or a gap where events may be missing. */
export type JobsLiveItem<E extends EventName = EventName> =
  | {
      /** An event on the channels. */
      readonly kind: "event";
      /** The event. */
      readonly event: Extract<EventWire, { type: E }>;
    }
  | {
      /** Events on the channels may have been missed: read the state again over HTTP. */
      readonly kind: "gap";
      /** Which, and why. `"slow-consumer"` with `fromSeq` `0` is the loop itself falling `maxBuffered` items behind. */
      readonly gap: JobsApiGapMessage;
    };

/** Options of `JobsLive.events()`. */
export interface JobsLiveEventsOptions<E extends EventName = EventName> {
  /** Only these event types. Default: every type on the channels. */
  readonly events?: readonly E[];
  /** Ends the iteration, and its subscription, when it aborts. */
  readonly signal?: AbortSignal;
  /**
   * Most items, events and gaps alike, waiting for the loop to read them.
   * Past it the oldest waiting items are dropped and replaced by one
   * `"slow-consumer"` gap, so a slow loop never slows the socket.
   * Default: `1000`.
   */
  readonly maxBuffered?: number;
}

/** What the iterator needs from the client. */
export interface LiveEventsSource {
  /** Holds channels. */
  readonly hold: (spec: LiveHolderSpec) => LiveHold;
  /** The connection's snapshot. */
  readonly snapshot: () => JobsLiveSnapshot;
  /** Calls `listener` after each change of the snapshot. */
  readonly onChange: (listener: () => void) => () => void;
  /** The epoch and highest `seq` seen. */
  readonly position: () => { epoch: string; seq: number } | undefined;
}

/** States after which the iteration ends. */
const ENDED_STATES: ReadonlySet<JobsLiveSnapshot["state"]> = new Set([
  "closed",
  "refused",
]);

/** The iterator behind `JobsLive.events()`. */
export function liveEvents<E extends EventName>(
  source: LiveEventsSource,
  channels: readonly string[],
  options: JobsLiveEventsOptions<E>,
): AsyncIterableIterator<JobsLiveItem<E>> {
  const maxBuffered = options.maxBuffered ?? 1000;
  const waiting: JobsLiveItem<E>[] = [];
  const readers: ((result: IteratorResult<JobsLiveItem<E>>) => void)[] = [];
  /** The `"slow-consumer"` gap at the head of `waiting`, while it is there. */
  let overflow: { kind: "gap"; gap: JobsApiGapMessage } | undefined;
  let done = false;
  /** Set by a close or a refusal: the iteration ends once `waiting` is read. */
  let ending = false;
  let hold: LiveHold | undefined;
  let stopWatching: (() => void) | undefined;

  /** Lets go of the channels and the client. */
  const detach = (): void => {
    hold?.release();
    hold = undefined;
    stopWatching?.();
    stopWatching = undefined;
    options.signal?.removeEventListener("abort", finish);
  };

  function finish(): void {
    if (done) return;
    done = true;
    detach();
    waiting.length = 0;
    for (const read of readers.splice(0))
      read({ done: true, value: undefined });
  }

  /** Ends once the items already waiting are read: for a close or a refusal. */
  const end = (): void => {
    ending = true;
    detach();
    if (waiting.length === 0) finish();
  };

  const push = (item: JobsLiveItem<E>): void => {
    if (done || ending) return;
    const read = readers.shift();
    if (read) {
      read({ done: false, value: item });
      return;
    }
    if (waiting.length >= maxBuffered) {
      // The oldest waiting items give way to one gap that says so.
      if (waiting[0] === overflow) waiting.shift();
      else
        overflow = {
          kind: "gap",
          gap: {
            type: "gap",
            epoch: "",
            fromSeq: 0,
            toSeq: 0,
            reason: "slow-consumer",
            channels: [...channels],
          },
        };
      while (waiting.length > 0 && waiting.length + 2 > maxBuffered)
        waiting.shift();
      const position = source.position();
      overflow.gap.epoch = position?.epoch ?? "";
      overflow.gap.toSeq = position?.seq ?? 0;
      waiting.unshift(overflow);
      // With room for the gap alone, the gap stands for this item too.
      if (waiting.length >= maxBuffered) return;
    }
    waiting.push(item);
  };

  const rejected = (list: readonly JobsApiAckRejection[]): void => {
    const refused = new Set(list.map((entry) => entry.channel));
    if (channels.length > 0 && channels.every((name) => refused.has(name)))
      end();
  };

  if (options.signal?.aborted || ENDED_STATES.has(source.snapshot().state)) {
    done = true;
  } else {
    hold = source.hold({
      channels,
      events: options.events,
      onEvent: (event) =>
        push({
          kind: "event",
          event: event as Extract<EventWire, { type: E }>,
        }),
      onGap: (gap) => push({ kind: "gap", gap }),
      onRejected: rejected,
    });
    stopWatching = source.onChange(() => {
      if (ENDED_STATES.has(source.snapshot().state)) end();
    });
    options.signal?.addEventListener("abort", finish, { once: true });
  }

  const iterator: AsyncIterableIterator<JobsLiveItem<E>> = {
    next: () => {
      const item = waiting.shift();
      if (item) return Promise.resolve({ done: false, value: item });
      if (ending) finish();
      if (done) return Promise.resolve({ done: true, value: undefined });
      return new Promise((resolve) => readers.push(resolve));
    },
    return: () => {
      finish();
      return Promise.resolve({ done: true, value: undefined });
    },
    [Symbol.asyncIterator]: () => iterator,
  };
  return iterator;
}
