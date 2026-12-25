/** The credential-stuffing panel's messages. */
import { defineMessages } from "../../../kit/i18n";

/** Credential stuffing: the sign-in figures. */
export const CREDENTIAL_STUFFING_TEXT = defineMessages(
  "security.analyticsLogin",
  {
    /** The panel's title. */
    title: "Credential stuffing",
    /** The spinner's label while it loads. */
    loading: "Loading credential stuffing",
    /** A figure with nothing counted. */
    none: "—",
    /** The share of sign-ins that failed in the range. */
    failureRatio: "Failure ratio",
    /** The baseline's label for a range of a day or less: the same hours on the seven days before. */
    sameHours: "Same hours, last 7 days",
    /** The baseline's label for a longer range: the period of the same length just before. */
    periodBefore: "The period before",
    /** Sign-ins that succeeded after failures. */
    successesAfterFailures: "Successes after failures",
    /** The table's accessible name. */
    tableLabel: "Most usernames tried from one address in a minute",
    /** The table's address column. */
    addressColumn: "Address",
    /** The table's figure column. */
    peakColumn: "Peak distinct usernames a minute",
  },
);
