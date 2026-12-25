/** The outcome mix panel's messages. */
import { defineMessages } from "../../../kit/i18n";

/** The outcome mix. */
export const OUTCOME_MIX_TEXT = defineMessages("security.analyticsOutcomes", {
  /** The panel's title. */
  title: "Outcome mix",
  /** The spinner's label while it loads. */
  loading: "Loading outcome mix",
  /** The bar of requests or answers that named no action or status class. */
  noValue: "(none)",
  /** A bar's figure: `share` is its share of the total, `count` its count. */
  share: "{share} ({count, number})",
  /** One bar in a chart's text summary; `label` is the action or status class, `share` its figure. */
  summaryItem: "{label} {share}",
  /** The actions chart's title. */
  byAction: "By action",
  /** The actions chart's summary when nothing was counted. */
  noRequests: "No requests.",
  /** The actions table's action column. */
  actionColumn: "Action",
  /** The tables' share column. */
  shareColumn: "Share",
  /** The status classes chart's title. */
  byClass: "By status class",
  /** The status classes chart's summary when nothing was counted. */
  noAnswers: "No answers.",
  /** The status classes table's class column. */
  classColumn: "Class",
});
