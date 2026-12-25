/** The traffic panel's messages. */
import { defineMessages } from "../../../kit/i18n";

/** Traffic over time. */
export const TRAFFIC_TEXT = defineMessages("security.analyticsTraffic", {
  /** The panel's title. */
  title: "Traffic over time",
  /** The spinner's label while it loads. */
  loading: "Loading traffic over time",
  /** The chart's title. */
  chartTitle: "Requests by action",
  /** The chart's text summary: the requests in the range by action group, and what rules in dry run would have blocked. Each argument is a count. */
  summary:
    "{all, plural, one {# request} other {# requests}}: {allow, number} allowed, {log, number} logged or tagged, {delay, number} delayed, {challenge, number} challenged, {block, number} blocked; {dryRun, number} would have been blocked by rules in dry run.",
  /** The summary's second sentence: the busiest bucket; `tier` is the bucket's size (`minute`, `hour` or `day`), `count` the buckets, `time` the busiest one's start, `requests` its requests. */
  busiest:
    "The busiest {tier, select, minute {minute} hour {hour} other {day}} of {count, number}: {time}, {requests, plural, one {# request} other {# requests}}.",
  /** The table's time column. */
  timeColumn: "Time",
});
