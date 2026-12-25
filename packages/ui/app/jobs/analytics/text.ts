/** The analytics sections' shared text: the range presets, the range caption and the unretained-range note. */
import { defineMessages } from "../../kit/i18n";

/** The analytics sections' messages. */
export const ANALYTICS_TEXT = defineMessages("jobs.analytics", {
  /** A range preset: the last 60 seconds. */
  last60s: "Last 60 seconds",
  /** A range preset: the last 5 minutes. */
  last5m: "Last 5 minutes",
  /** A range preset: the last 10 minutes. */
  last10m: "Last 10 minutes",
  /** A range preset: the last 30 minutes. */
  last30m: "Last 30 minutes",
  /** A range preset: the last hour. */
  last1h: "Last hour",
  /** A range preset: the last 6 hours. */
  last6h: "Last 6 hours",
  /** A range preset: the last 24 hours. */
  last24h: "Last 24 hours",
  /**
   * The caption under a section that shows exactly the range asked for;
   * `resolution` is the bucket size it is drawn at, e.g. "1-minute buckets".
   */
  shownIn: "Shown in {resolution}.",
  /**
   * The caption when the API kept too little history at the resolution asked
   * for; `resolution` is the bucket size it answered with.
   */
  clampedRetention:
    "This is not exactly the range asked for: this API does not keep that far back at the resolution asked for, so it answered with {resolution}.",
  /**
   * The caption when the span asked for has more points than one answer
   * carries; `resolution` is the bucket size it answered with.
   */
  clampedMaxBuckets:
    "This is not exactly the range asked for: that span at the resolution asked for is more points than one response carries, so it answered with {resolution}.",
  /**
   * The caption when the API does not serve the resolution asked for;
   * `resolution` is the bucket size it answered with.
   */
  clampedResolution:
    "This is not exactly the range asked for: this API does not serve the resolution asked for, so it answered with {resolution}.",
  /**
   * The caption when the storage backend cannot record buckets that fine;
   * `resolution` is the bucket size it answered with.
   */
  clampedDriver:
    "This is not exactly the range asked for: this backend cannot record that fineness at all, so it answered with {resolution}.",
  /**
   * The caption when the range was changed for a reason this version of the
   * UI does not know; `resolution` is the bucket size it answered with.
   */
  clampedOther:
    "This is not exactly the range asked for: it was answered with {resolution}.",
  /** The note's heading when the whole range is older than the API keeps. */
  notRetainedTitle: "No numbers are kept for this range",
  /** The note's text when the whole range is older than the API keeps and it does not say what it still has. */
  notRetainedDetail:
    "The whole range is older than this API keeps. That is not the same as nothing happening: whatever was counted then is no longer kept. Pick a more recent range.",
  /**
   * The note's text when the whole range is older than the API keeps; `from`
   * is the date and time of the oldest figure kept, inside the `time` tag.
   */
  notRetainedDetailFrom:
    "The whole range is older than this API keeps — its oldest figure is from <time>{from}</time>. That is not the same as nothing happening: whatever was counted then is no longer kept. Pick a more recent range.",
});
