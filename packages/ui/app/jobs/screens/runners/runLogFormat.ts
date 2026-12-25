import type { RunLogLevel, RunLogStream } from "../../api/types";
import type { BadgeTone } from "../../../kit/components/Badge";
import {
  DEFAULT_REDACT_REPLACEMENT,
  RUN_LOG_HINT_MS,
  RUN_LOG_LEVELS,
  RUN_LOG_STREAMS,
} from "../../api/contract";
import { getText } from "../../../kit/i18n";
import { RUN_LOGS_TEXT } from "./text";

/**
 * How a run's captured output is labelled: the streams a filter offers, the
 * severity colours, and a line's clock time.
 *
 * Every list here is built from the contract's own (`RUN_LOG_STREAMS`,
 * `RUN_LOG_LEVELS`), so a stream or a level the API adds appears with no
 * change on this side.
 */

/**
 * What capture sees and what it never does, stated wherever a run's log is
 * shown. It is a documented limit of how @bunnery/jobs captures output, not a gap
 * in this view: a quiet log does not prove a quiet run.
 *
 * Every mode captures its console now: a spawned run through its pipes, a
 * `worker` or `in-process` run by attributing each `console` call to the run
 * that made it (so two runs at once each keep their own). What escapes is
 * what bypasses both; the note names the gaps a user will actually hit, and
 * the README carries the full list.
 */
export function captureGapNote(): string {
  return getText(RUN_LOGS_TEXT)("captureGap");
}

/**
 * That a stored line may not read exactly as the run printed it: capture
 * redacts values that look like secrets before storing a line, by default.
 * Deliberately no list of what it catches — the defaults are the backend's
 * and may change, and a list here would go stale.
 */
export function redactionNote(): string {
  return getText(RUN_LOGS_TEXT)("redaction", {
    replacement: DEFAULT_REDACT_REPLACEMENT,
  });
}

/**
 * The note on a live run's log saying how it is followed: by the runner's
 * `logs` hint, with `poll` as the fallback, while live updates have relaxed
 * the poll beyond `base`; by polling every `base` otherwise. Either way it
 * ends by saying that, while the run is going, the log itself is the line
 * count: a live run's record carries none until the run settles.
 */
export function followingNote(poll: number | false, base: number): string {
  const t = getText(RUN_LOGS_TEXT);
  if (poll === false || poll <= base) {
    return t("followingPoll", { seconds: String(base / 1000) });
  }
  return t("followingLive", {
    hint: String(RUN_LOG_HINT_MS / 1000),
    poll: String(poll / 1000),
  });
}

/** What the stream filter is called in the URL. */
export const STREAM_PARAM = "logStream";

/** What the `logs` URL parameter holds: the run id whose log is open. */
export const LOGS_PARAM = "logs";

/**
 * How a stream is labelled in the filter and beside a line: `log` (the
 * runner's own logger) in words, any other by its own name, as `stdout` and
 * `stderr` read the same in every language.
 */
export function streamLabel(stream: RunLogStream): string {
  return stream === "log" ? getText(RUN_LOGS_TEXT)("streamLog") : stream;
}

/** The stream filter's choices: every stream, then one per `RUN_LOG_STREAMS` in the order it offers them. */
export function streamOptions(): { value: string; label: string }[] {
  return [
    { value: "", label: getText(RUN_LOGS_TEXT)("everyStream") },
    ...RUN_LOG_STREAMS.map((stream) => ({
      value: stream,
      label: streamLabel(stream),
    })),
  ];
}

/** Whether `value` names a stream the API knows; anything else means no filter. */
export function isRunLogStream(
  value: string | null | undefined,
): value is RunLogStream {
  return (
    value !== null &&
    value !== undefined &&
    (RUN_LOG_STREAMS as readonly string[]).includes(value)
  );
}

/**
 * The badge colour of a level, by its place in `RUN_LOG_LEVELS` (increasing
 * severity): `error` and above are danger, `warn` warning, `info` info, the
 * quieter ones neutral. A level the list does not hold is neutral, so a
 * logger that grows a level still renders.
 */
export function levelTone(level: RunLogLevel): BadgeTone {
  const rank = (RUN_LOG_LEVELS as readonly string[]).indexOf(level);
  if (rank < 0) {
    return "neutral";
  }
  if (rank >= RUN_LOG_LEVELS.indexOf("error")) {
    return "danger";
  }
  if (rank >= RUN_LOG_LEVELS.indexOf("warn")) {
    return "warning";
  }
  return rank >= RUN_LOG_LEVELS.indexOf("info") ? "info" : "neutral";
}

/** Two digits, for {@link formatClockTime}. */
function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

/**
 * A line's local clock time, `HH:MM:SS.mmm` — the time of day, not a
 * relative age: consecutive lines are milliseconds apart, and "now" would
 * say nothing about their order. The ISO instant goes in the `<time>`'s
 * `dateTime` and `title` beside it.
 */
export function formatClockTime(at: number): string {
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) {
    return "--:--:--.---";
  }
  return `${pad(when.getHours())}:${pad(when.getMinutes())}:${pad(when.getSeconds())}.${pad(when.getMilliseconds(), 3)}`;
}

/** The ISO instant of a line, or `undefined` when its `at` is not a time. */
export function isoTime(at: number): string | undefined {
  const when = new Date(at);
  return Number.isNaN(when.getTime()) ? undefined : when.toISOString();
}
