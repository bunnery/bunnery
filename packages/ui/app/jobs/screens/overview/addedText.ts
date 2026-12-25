/** The text of the Overview's "added in range" group, kept apart so it loads with that group's chunk. */
import { defineMessages } from "../../../kit/i18n";

/** The "added in range" group's messages. */
export const OVERVIEW_ADDED_TEXT = defineMessages("jobs.overviewAdded", {
  /** The group's title; `muted` wraps the qualifier shown dimmed. */
  title: "Added in range, where they are now <muted>(still stored)</muted>",
  /** The cell of every job added in the range. */
  total: "Total",
  /** Shown when the counts fail to load; `message` is the error's text. */
  error: "Could not load: {message}",
  /** The spinner's label while the counts load. */
  loading: "Loading jobs added in the range",
  /** The note under the group, on how it differs from the finished counts. */
  note: "Counted by when jobs were added, not finished, so it will not match Finished in range; queues that remove finished jobs show few completed.",
});
