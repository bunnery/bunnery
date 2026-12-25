/** The headline figures' messages. */
import { defineMessages } from "../../../kit/i18n";

/** The headline figures above the panels. */
export const HEADLINE_TEXT = defineMessages("security.analyticsHeadline", {
  /** The figure strip's accessible name. */
  title: "Headline",
  /** The spinner's label while the figures load. */
  loading: "Loading headline",
  /** The bans in force now. */
  activeBans: "Active bans",
  /** The note under the active bans; `count` is the bans made in the range, inside `<made>` (its figure). */
  bansMade: "<made>{count, number}</made> made in the range",
  /** The requests refused in the range. */
  refusedRequests: "Refused requests",
  /** The distinct addresses refused in the range. */
  refusedAddresses: "Refused addresses",
  /** The refused addresses' figure when the read counted them all; `count` is the addresses. */
  addresses: "{count, number}",
  /** The refused addresses' figure when the read stopped at its bound (there are at least this many); `count` is the addresses counted. */
  addressesAtLeast: "{count, number}+",
  /** The requests refused by request rules and managed probes. */
  ruleRefusals: "Request-rule refusals",
  /** The requests refused by Tor rules. */
  torRefusals: "Tor refusals",
  /** The challenges passed and failed, one figure. */
  challenges: "Challenges passed / failed",
  /** The challenges' figure; `passed` and `failed` are the counts, inside `<passedFigure>` and `<failedFigure>` (their figures). */
  challengesValue:
    "<passedFigure>{passed, number}</passedFigure> / <failedFigure>{failed, number}</failedFigure>",
});
