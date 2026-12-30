/**
 * Which live messages a stream applies, across the streams the provider
 * opens one after another (#963).
 *
 * The provider opens a new stream whenever its topic set changes (a screen
 * asks for `events` or `overview`, the scope changes). The new stream
 * resumes from the old one's cursor (`Last-Event-ID`), so the hub replays
 * what was published in between, and nothing on a topic held throughout is
 * lost. The hub replays every topic the new session subscribes to, though,
 * including topics the old stream never held: those messages predate the
 * screen that asked for them, which reads its data fresh, so applying them
 * would show or count them twice. Every message names its `topic` and its
 * place on the hub (`epoch`, `seq`), and each stream's `subscribed` message
 * says where the hub was when it subscribed. So the provider keeps, per
 * topic, the place up to which that topic is applied (its mark):
 *
 * - a message at or before its topic's mark is not applied again (a replay
 *   of what the old stream delivered);
 * - a topic with no mark (new to this stream) is marked at the stream's
 *   `subscribed` place: its replays are dropped, what follows is applied.
 *   On a resumed stream, messages for it that arrive before `subscribed`
 *   wait for it; a fresh stream (no cursor) is replayed nothing, so its
 *   messages are applied as they come;
 * - a `gap` (the hub could not replay) refetches everything, so every topic
 *   is marked at the gap's place;
 * - once the stream knows the hub's epoch, a message from another epoch
 *   (sent before a restarted hub's `gap`) is not applied;
 * - marks are kept only for the topics of the stream opened last, so a topic
 *   dropped and asked for again starts afresh.
 *
 * A message without a place (`overview`, `more`, a test's bare event) is
 * applied as it comes.
 */

/** A place on the hub. */
interface Place {
  /** The hub's epoch. */
  readonly epoch: string;
  /** The message's sequence number in it. */
  readonly seq: number;
}

/** A message's data as the stream decoded it: an object for every message the gate places, anything else applied as it comes. */
export type LiveMessageData =
  object | string | number | boolean | null | undefined;

/** The marks, by topic, kept across the provider's streams. */
export type LiveMarks = Map<string, Place>;

/** `{ epoch, seq }` from a message's data, when it has both. */
function placeOf(data: LiveMessageData): Place | undefined {
  return typeof data === "object" &&
    data !== null &&
    "epoch" in data &&
    typeof data.epoch === "string" &&
    "seq" in data &&
    typeof data.seq === "number"
    ? { epoch: data.epoch, seq: data.seq }
    : undefined;
}

/** A message's `topic`, when it names one. */
function topicOf(data: LiveMessageData): string | undefined {
  return typeof data === "object" &&
    data !== null &&
    "topic" in data &&
    typeof data.topic === "string"
    ? data.topic
    : undefined;
}

/** The string members of `value`, when it is an array (a `subscribed` message's `topics`). */
function readStrings(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((item) => typeof item === "string")
    : undefined;
}

/** The topics a `subscribed` message names, when it names them. */
function topicsOf(data: LiveMessageData): string[] | undefined {
  return typeof data === "object" && data !== null && "topics" in data
    ? readStrings(data.topics)
    : undefined;
}

/** Keeps the marks of `topics` only, as a stream for them opens. */
export function keepMarks(marks: LiveMarks, topics: readonly string[]): void {
  const kept = new Set(topics);
  for (const topic of [...marks.keys()]) {
    if (!kept.has(topic)) marks.delete(topic);
  }
}

/** One stream's gate; see the module's description. */
export interface LiveGate {
  /** A message: `apply` runs now, later (after `subscribed`), or never (a replay already applied). */
  readonly message: (data: LiveMessageData, apply: () => void) => void;
  /** The stream's `subscribed` message: marks its new topics, then lets the waiting messages through. */
  readonly subscribed: (data: LiveMessageData) => void;
  /** The stream's `gap`: everything is refetched, so every topic of the stream is marked at it. */
  readonly gap: (data: LiveMessageData) => void;
  /** The cursor the stream reached after `subscribed` (`"<epoch>:<seq>"`), or `""` before it. */
  readonly subscribedAt: () => string;
}

/** A gate for a stream of `topics` over `marks`; `resumed` when it was opened with a cursor (and so may replay). */
export function liveGate(
  marks: LiveMarks,
  topics: readonly string[],
  resumed: boolean,
): LiveGate {
  let at: Place | undefined;
  const waiting: [data: LiveMessageData, apply: () => void][] = [];
  const message = (data: LiveMessageData, apply: () => void): void => {
    const topic = topicOf(data);
    const place = placeOf(data);
    if (topic === undefined || place === undefined) {
      apply();
      return;
    }
    // From another life of the hub than the one this stream now speaks to
    // (before a reconnection's `gap`): what it said was read afresh.
    if (at !== undefined && place.epoch !== at.epoch) return;
    const mark = marks.get(topic);
    if (mark === undefined || mark.epoch !== place.epoch) {
      // A topic new to a resumed stream: wait until `subscribed` marks it.
      if (resumed && at === undefined) {
        waiting.push([data, apply]);
        return;
      }
    } else if (place.seq <= mark.seq) {
      return;
    }
    marks.set(topic, place);
    apply();
  };
  const release = () => {
    for (const [data, apply] of waiting.splice(0)) message(data, apply);
  };
  return {
    message,
    subscribed: (data) => {
      const place = placeOf(data);
      if (place === undefined) return;
      at = place;
      for (const topic of topicsOf(data) ?? topics) {
        const mark = marks.get(topic);
        if (mark === undefined || mark.epoch !== place.epoch) {
          marks.set(topic, place);
        }
      }
      release();
    },
    gap: (data) => {
      const place = placeOf(data);
      if (place === undefined) return;
      at = place;
      for (const topic of topics) marks.set(topic, place);
      release();
    },
    subscribedAt: () => (at === undefined ? "" : `${at.epoch}:${at.seq}`),
  };
}
