/** The activity feed panel's messages. */
import { defineMessages } from "../../../kit/i18n";

/** The activity feed. */
export const ACTIVITY_FEED_TEXT = defineMessages("security.analyticsFeed", {
  /** The panel's title. */
  title: "Activity",
  /** The spinner's label while it loads. */
  loading: "Loading activity",
  /** A cell with no subject. */
  none: "—",
  /** The button that shows the decisions held while the feed was paused; `count` is how many. */
  newCount: "{count, number} new",
  /** Shown when no decision has been made yet. */
  empty: "No decision yet.",
  /** Shown when the stream skipped decisions it could not send in time; `count` is how many. */
  more: "{count, plural, one {# more decision} other {# more decisions}} arrived too fast to list.",
  /** The list's accessible name. */
  listLabel: "Latest decisions",
});
