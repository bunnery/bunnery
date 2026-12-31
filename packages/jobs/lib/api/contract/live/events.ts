import type { EventName } from "../constants";
import type { EventWire, JobsApiAckRejection, JobsApiGapMessage } from "../ws";
import type {
  JobsLivePosition,
  JobsLiveSnapshot,
  LiveHold,
  LiveHolderSpec,
} from "./client";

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
      /**
       * Which, and why. A `"slow-consumer"` gap the client adds itself, for
       * the loop falling `maxBuffered` items behind, spans the events it
       * dropped, `fromSeq` to `toSeq`.
       */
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
  readonly position: () => JobsLivePosition | undefined;
}

/** States after which the iteration ends. */
const ENDED_STATES: ReadonlySet<JobsLiveSnapshot["state"]> = new Set([
  "closed",
  "refused",
]);

/**
 * Whether an event is one of `events`' types: every type when `events` is
 * not given, which is what a subscription without a filter receives.
 */
export function isEventIn<E extends EventName>(
  event: EventWire,
  events: readonly E[] | undefined,
): event is Extract<EventWire, { type: E }> {
  const names: readonly string[] | undefined = events;
  return names === undefined || names.includes(event.type);
}

/** The iterator behind `JobsLive.events()`. */
export function liveEvents<E extends EventName>(
  source: LiveEventsSource,
  channels: readonly string[],
  options: JobsLiveEventsOptions<E>,
): AsyncIterableIterator<JobsLiveItem<E>> {
  const maxBuffered = options.maxBuffered ?? 1000;
  const waiting: JobsLiveItem<E>[] = [];
  /**
   * Where each waiting event stands, by item: an event's own position, an
   * overflow gap's first dropped event's. `position()` stays before the
   * oldest, so a saved position never passes an event the loop has not read.
   */
  const marks = new WeakMap<JobsLiveItem<E>, JobsLivePosition>();
  /** The position of the oldest waiting item that has one. */
  const behind = (): JobsLivePosition | undefined => {
    for (const item of waiting) {
      const mark = marks.get(item);
      if (mark) return mark;
    }
    return undefined;
  };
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

  const push = (item: JobsLiveItem<E>, at?: JobsLivePosition): void => {
    if (done || ending) return;
    const read = readers.shift();
    if (read) {
      read({ done: false, value: item });
      return;
    }
    if (at) marks.set(item, at);
    if (waiting.length >= maxBuffered) {
      // The oldest waiting items give way to one gap that says so.
      let first: JobsLivePosition | undefined;
      if (waiting[0] === overflow) first = marks.get(waiting.shift()!);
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
      let last: JobsLivePosition | undefined;
      while (waiting.length > 0 && waiting.length + 2 > maxBuffered) {
        const dropped = marks.get(waiting.shift()!);
        first ??= dropped;
        last = dropped ?? last;
      }
      // With room for the gap alone, the gap stands for this item too.
      const alone = waiting.length + 2 > maxBuffered;
      if (alone) {
        first ??= at;
        last = at ?? last;
      }
      if (first) {
        marks.set(overflow, first);
        overflow.gap.fromSeq = first.seq;
      }
      const end = last ?? first;
      overflow.gap.epoch = end?.epoch ?? source.position()?.epoch ?? "";
      if (end) overflow.gap.toSeq = end.seq;
      waiting.unshift(overflow);
      if (alone) return;
    }
    waiting.push(item);
  };

  const rejected = (list: readonly JobsApiAckRejection[]): void => {
    const refused = new Set(list.map((entry) => entry.channel));
    if (channels.length > 0 && channels.every((name) => refused.has(name)))
      end();
  };

  // A client not started yet (`deferStart`) reads closed with no reason: it
  // is about to connect, so only a real close or refusal ends a new loop.
  const now = source.snapshot();
  if (
    options.signal?.aborted ||
    (ENDED_STATES.has(now.state) && now.reason !== null)
  ) {
    done = true;
  } else {
    hold = source.hold({
      channels,
      events: options.events,
      onEvent: (event, at) => {
        if (isEventIn(event, options.events)) {
          push({ kind: "event", event }, at);
        }
      },
      behind,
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
