/** The IP-intel sources panel's messages. */
import { defineMessages } from "../../../kit/i18n";

/** IP-intel sources. */
export const INTEL_SOURCES_TEXT = defineMessages("security.analyticsIntel", {
  /** The panel's title. */
  title: "IP-intel sources",
  /** The spinner's label while it loads. */
  loading: "Loading IP-intel sources",
  /** Shown when no agent reports an IP feed. */
  empty: "No agent reports an IP feed.",
  /** The table's accessible name. */
  tableLabel: "IP feeds",
  /** The feed column. */
  feedColumn: "Feed",
  /** The size column. */
  sizeColumn: "Size",
  /** The last refresh column. */
  lastRefreshColumn: "Last refresh",
  /** The last failure column. */
  lastFailureColumn: "Last failure",
  /** The column of how many agents report the feed. */
  agentsColumn: "Agents",
  /** The last refresh cell of a feed never refreshed. */
  never: "never",
  /** A cell with no value. */
  none: "—",
});
