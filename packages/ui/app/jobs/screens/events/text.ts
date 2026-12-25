/** The Events console's text: the channel picker, the type filter and the log. */
import { defineMessages } from "../../../kit/i18n";

/** The Events console's messages. */
export const EVENTS_TEXT = defineMessages("jobs.events", {
  /** The page's heading. */
  title: "Events",
  /** The card holding the channel picker and the type filter. */
  subscription: "Subscription",
  /** The channel picker's name, and its scope field's label. */
  channel: "Channel",
  /** A scope: every event; `all` is the channel's name. */
  scopeAll: "Everything (all)",
  /** A scope: every queue's events; `queues` is the channel's name. */
  scopeQueues: "Every queue (queues)",
  /** A scope: one queue's events. */
  scopeQueue: "One queue",
  /** A scope: one job's events. */
  scopeJob: "One job",
  /** A scope: every runner's events; `runners` is the channel's name. */
  scopeRunners: "Every runner (runners)",
  /** A scope: one runner's events. */
  scopeRunner: "One runner",
  /** A scope: every worker's events; `workers` is the channel's name. */
  scopeWorkers: "Every worker (workers)",
  /** A scope: the events of one queue's workers. */
  scopeQueueWorkers: "One queue's workers",
  /** The target select's placeholder. */
  chooseName: "Choose a name",
  /** The target select's empty first option. */
  choose: "Choose…",
  /** The target text box's placeholder: an example queue name. */
  targetExample: "e.g. emails",
  /** The queue field's label. */
  queue: "Queue",
  /** The job id field's label. */
  jobId: "Job id",
  /** The job id field's placeholder: an example id. */
  jobIdExample: "e.g. 42",
  /** The runner field's label. */
  runner: "Runner",
  /** The button that applies a targeted channel. */
  watch: "Watch",
  /** The type filter's summary, when it lets every type through. */
  typesAll: "Types: all",
  /** The type filter's summary; `types` lists the chosen event types. */
  types: "Types: {types}",
  /** The type checkboxes' group name, read by screen readers. */
  eventTypes: "Event types",
  /** The button that clears the type filter. */
  allTypes: "All types",
  /** The start of the note on the link's ignored types. */
  ignored: "Ignored in the link's types:",
  /** An ignored type that is no event type; `name` is the name as written, in `code`. */
  ignoredUnknown: "<code>{name}</code> (not an event type)",
  /** An ignored type the channel does not carry; `name` is the name as written, in `code`, and `channel` the channel. */
  ignoredChannel: "<code>{name}</code> ({channel} does not carry it)",
  /** The end of the note on ignored types, when none was left to filter on. */
  showingAll: "Showing every type.",
  /** The channel watched now; `code` wraps the channel's name. */
  watching: "Watching <code>{channel}</code>",
  /** A refused channel; `channel` is the channel and `reason` the server's reason code. */
  refused:
    "The server refused <code>{channel}</code>: <strong>{reason}</strong>",
  /** A refused channel, with the server's explanation in `detail`. */
  refusedDetail:
    "The server refused <code>{channel}</code>: <strong>{reason}</strong> ({detail})",
  /** The log's card title. */
  log: "Log",
  /** The log's row count; `max` is the formatted number of rows kept. */
  rows: "{count, plural, one {# row} other {# rows}} (the latest {max} are kept)",
  /** While paused: `held` is the formatted count of events held back. */
  held: "{held} held",
  /** While paused: `held` and `dropped` are formatted counts of events held back and dropped. */
  heldDropped: "{held} held, {dropped} dropped",
  /** The button that resumes the paused log. */
  resume: "Resume",
  /** The button that pauses the log. */
  pause: "Pause",
  /** The button that empties the log. */
  clear: "Clear",
  /** The log table's name, read by screen readers. */
  table: "Events, newest first",
  /** The log's time column header. */
  columnTime: "Time",
  /** The log's event column header. */
  columnEvent: "Event",
  /** The log's target column header. */
  columnTarget: "Target",
  /** The log's id column header. */
  columnId: "Id",
  /** The log's payload column header. */
  columnPayload: "Payload",
  /** A payload viewer's name; `type` is the event type and `key` the row's number. */
  payload: "Payload of {type} #{key}",
  /** A gap row's title; `reason` is the server's reason code. */
  gap: "gap: {reason}",
  /** A gap row's range; `from` and `to` are event sequence numbers. */
  missingRange: "events {from}–{to} may be missing",
  /** A gap row's range on some channels; `from` and `to` are sequence numbers, `channels` lists the channels. */
  missingRangeOn: "events {from}–{to} may be missing on {channels}",
  /** A gap row with no range. */
  missing: "events may be missing",
  /** A gap row with no range, on some channels; `channels` lists the channels. */
  missingOn: "events may be missing on {channels}",
  /** The empty log's title when producers publish no events. */
  notPublishingTitle: "Producers are not publishing events",
  /** The empty log's description when producers publish no events. */
  notPublishingDescription:
    "This API reports publishing: false. The queues and runners it manages emit no events, so nothing will arrive here; the screens refresh by polling instead.",
  /** The empty log's title when the API sees only its own process's events. */
  localTitle: "Only this API process's own events",
  /** The empty log's description when the API sees only its own process's events. */
  localDescription:
    "This API reports events: local. It sees only the events of work done in its own process; jobs and runs handled by other processes will not appear here.",
  /** The empty log's title when live updates are off. */
  offTitle: "Live updates are off",
  /** The empty log's description when live updates are off and no reason was given. */
  noSocket: "There is no socket to the API.",
  /** The empty log's title while nothing has arrived. */
  waitingTitle: "Waiting for events",
  /** The empty log's description while nothing has arrived; `code` wraps the channel's name. */
  waitingDescription: "Nothing has arrived on <code>{channel}</code> yet.",
});
