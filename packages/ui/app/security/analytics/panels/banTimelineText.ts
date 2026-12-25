/** The ban timeline panel's messages. */
import { defineMessages } from "../../../kit/i18n";

/** The ban timeline. */
export const BAN_TIMELINE_TEXT = defineMessages("security.analyticsBans", {
  /** The panel's title. */
  title: "Ban timeline",
  /** The spinner's label while it loads. */
  loading: "Loading ban timeline",
  /** One source's bans in the summary; `count` is its bans, `source` the source as the API names it. */
  sourceCount: "{count, number} {source}",
  /** The bans in force now; `count` is how many. */
  active: "{count, number} in force now",
  /** The chart's title. */
  chartTitle: "Bans made",
  /** The chart's summary; `made` is the bans made in the range, `lifted` the bans lifted. */
  summary:
    "{made, plural, one {# ban} other {# bans}} made in the range, {lifted, number} lifted.",
  /** The chart's summary with the bans made by source; `sources` lists each source's count. */
  summarySources:
    "{made, plural, one {# ban} other {# bans}} made in the range ({sources}), {lifted, number} lifted.",
  /** Added to the summary when the read stopped at its bound. */
  truncated: "The read stopped at its bound: the counts are a floor.",
  /** The table's time column. */
  timeColumn: "Time",
  /** The table's bans made column. */
  madeColumn: "Made",
  /** The table's bans lifted column. */
  liftedColumn: "Lifted",
  /** Shown when no ban was made or lifted in the range. */
  empty: "No ban made or lifted in this range.",
});
