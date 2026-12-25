/** The identifier patterns panel's messages. */
import { defineMessages } from "../../../kit/i18n";

/** Identifier patterns. */
export const PATTERNS_TEXT = defineMessages("security.analyticsPatterns", {
  /** The panel's title. */
  title: "Identifier patterns",
  /** The spinner's label while it loads. */
  loading: "Loading identifier patterns",
  /** The pattern of hits that named none. */
  noPattern: "(none)",
  /** Shown when no pattern hit in the range. */
  empty: "No pattern hit in this range.",
  /** The patterns table's accessible name. */
  tableLabel: "Patterns",
  /** The pattern column. */
  patternColumn: "Pattern",
  /** The hits columns. */
  hitsColumn: "Hits",
  /** The last hit column. */
  lastHitColumn: "Last hit",
  /** A cell with no value. */
  none: "—",
  /** The hidden header of the addresses column, and each row's button that lists the addresses a pattern tripped. */
  addresses: "Addresses",
  /** The addresses table's accessible name; `pattern` is the pattern's id. */
  trippedLabel: "Addresses {pattern} tripped",
  /** The addresses table's address column. */
  addressColumn: "Address",
});
