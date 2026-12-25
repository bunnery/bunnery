/** The analytics page's own messages: its heading and its range control (both in the first load). */
import { defineMessages } from "../../kit/i18n";

/** The analytics page's frame. */
export const ANALYTICS_TEXT = defineMessages("security.analytics", {
  /** The page heading; `scope` is the scope on screen, as people read it. */
  title: "Analytics: {scope}",
});

/** The analytics page's range control. */
export const ANALYTICS_RANGE_TEXT = defineMessages("security.analyticsRange", {
  /** The range control's accessible name. */
  label: "Analytics range",
  /** The preset of the last 15 minutes. */
  last15Minutes: "Last 15 minutes",
  /** The preset of the last hour. */
  lastHour: "Last hour",
  /** The preset of the last 6 hours. */
  last6Hours: "Last 6 hours",
  /** The preset of the last 24 hours. */
  last24Hours: "Last 24 hours",
  /** The preset of the last 7 days. */
  last7Days: "Last 7 days",
  /** The preset of the last 30 days. */
  last30Days: "Last 30 days",
  /** The segment of the last hour, as short as it reads on its button. */
  short1h: "1h",
  /** The segment of the last 24 hours, short. */
  short24h: "24h",
  /** The segment of the last 7 days, short. */
  short7d: "7d",
  /** The segment of the last 30 days, short. */
  short30d: "30d",
  /** The button that opens the picker for any other range. */
  other: "Other…",
  /** The picker's accessible name. */
  otherLabel: "Other analytics range",
});
