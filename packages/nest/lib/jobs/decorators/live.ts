import type { EventName, EventWire } from "@bunnery/jobs/api/contract";
import type { TypedListenerDecorator } from "./events";
import { JOBS_LIVE_LISTENERS_METADATA } from "../metadata";
import {
  decoratedHolder,
  fieldOf,
  isObjectLike,
  isStringList,
  readMetadataList,
} from "../reflection";

/** What {@link OnJobsLiveEvent} takes beside the channels. */
export interface OnJobsLiveEventOptions<E extends EventName = EventName> {
  /** Only these event types, which also narrow the method's event. Default: every type on the channels. */
  readonly events?: readonly E[];
}

/** What one `@OnJobsLiveEvent()` recorded on a method. */
export interface JobsLiveListenerMetadata {
  /** The channels, from `jobsLiveChannels`. */
  readonly channels: readonly string[];
  /** The event types, when filtered. */
  readonly events: readonly EventName[] | undefined;
}

/**
 * Calls the method with each event on `channels` that `BunJobsLiveModule`'s
 * client receives: the live events of a jobs API, possibly another
 * service's. The module subscribes every decorated method of a singleton
 * provider at bootstrap, before it connects. A method that throws or
 * rejects is logged and the others go on; the socket is not affected.
 * Gaps (events that may be missing) are logged as warnings.
 *
 * ```ts
 * @OnJobsLiveEvent([jobsLiveChannels.queue("emails")], { events: ["failed"] })
 * failed(event: Extract<EventWire, { type: "failed" }>) { … }
 * ```
 *
 * @param channels Channel names, from `jobsLiveChannels`.
 * @param options See {@link OnJobsLiveEventOptions}.
 * @throws a `TypeError` for a `channels` that is not an array of strings.
 */
export function OnJobsLiveEvent<const E extends EventName = EventName>(
  channels: readonly string[],
  options: OnJobsLiveEventOptions<E> = {},
): TypedListenerDecorator<(event: Extract<EventWire, { type: E }>) => unknown> {
  if (
    !Array.isArray(channels) ||
    !channels.every((channel) => typeof channel === "string")
  )
    throw new TypeError(
      "@OnJobsLiveEvent(): channels must be an array of channel names",
    );
  const listener: JobsLiveListenerMetadata = {
    channels: [...channels],
    events: options.events ? [...options.events] : undefined,
  };
  return (
    target: object,
    _key: string | symbol,
    descriptor?: PropertyDescriptor,
  ) => {
    const method = decoratedHolder(target, descriptor);
    const existing = readMetadataList(
      isJobsLiveListenerMetadata,
      JOBS_LIVE_LISTENERS_METADATA,
      method,
      { own: true },
    );
    Reflect.defineMetadata(
      JOBS_LIVE_LISTENERS_METADATA,
      [...existing, listener],
      method,
    );
  };
}

/** Whether `value` is what `@OnJobsLiveEvent()` stores. */
function isJobsLiveListenerMetadata(
  value: unknown,
): value is JobsLiveListenerMetadata {
  if (!isObjectLike(value)) return false;
  const events = fieldOf(value, "events", (field) => field);
  return (
    fieldOf(value, "channels", isStringList) &&
    (events === undefined || isStringList(events))
  );
}

/** What `@OnJobsLiveEvent()` recorded on a method. */
export function liveListenersOf(
  method: object,
): readonly JobsLiveListenerMetadata[] {
  return readMetadataList(
    isJobsLiveListenerMetadata,
    JOBS_LIVE_LISTENERS_METADATA,
    method,
  );
}
