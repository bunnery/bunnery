/** The per-rule hits panel's messages. */
import { defineMessages } from "../../../kit/i18n";

/** Per-rule hits. */
export const RULE_HITS_TEXT = defineMessages("security.analyticsRuleHits", {
  /** The panel's title, and its table's accessible name. */
  title: "Per-rule hits",
  /** The spinner's label while it loads. */
  loading: "Loading per-rule hits",
  /** The rule of hits that named none. */
  noRule: "(none)",
  /** Shown when no rule hit in the range. */
  empty: "No rule hit in this range.",
  /** The rule column. */
  ruleColumn: "Rule",
  /** The hits column (sorts by it). */
  hitsColumn: "Hits",
  /** The blocks column (sorts by it). */
  blocksColumn: "Blocks",
  /** The dry run's would-blocks column (sorts by it). */
  wouldBlockColumn: "Would block (dry run)",
  /** The false-positive reports column (sorts by it). */
  falsePositivesColumn: "False positives",
  /** The trend column. */
  trendColumn: "Trend",
  /** A trend sparkline's accessible name; `rule` is the rule's id. */
  trendLabel: "{rule}: hits over the range",
});
