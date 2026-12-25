/** The text of the CAPTCHA providers' health and the CAPTCHA analytics panel. */
import { defineMessages } from "../../kit/i18n/define";

/** The messages. */
export const CAPTCHA_STATUS_TEXT = defineMessages("security.captchaStatus", {
  /** A provider's breaker: answering. */
  stateUp: "Up",
  /** A provider's breaker: open, not asked. */
  stateDown: "Down",
  /** A provider's breaker: one request trying it again. */
  stateTrial: "Trying again",
  /** The service page's card title. */
  serviceTitle: "CAPTCHA providers",
  /** The card's line under the title. */
  serviceIntro:
    "What this service's agents report of each provider its code registers: its breaker, the unavailable answers in a row, and the last error.",
  /** The card's loading text. */
  serviceLoading: "Loading the providers",
  /** The card's error title. */
  serviceError: "The providers could not be read",
  /** No agent of the service reports a provider. */
  serviceNone:
    "This service's agents report no CAPTCHA provider. Providers are registered in the service's code with captchaProviders(); they show here after the next heartbeat.",
  /** The table's name. */
  serviceTable: "This service's CAPTCHA providers",
  /** A column. */
  colProvider: "Provider",
  /** A column. */
  colKind: "Kind",
  /** A column. */
  colState: "State",
  /** A column. */
  colFailures: "Unavailable in a row",
  /** A column. */
  colLastError: "Last error",
  /** A column. */
  colAgents: "Agents",
  /** A down provider's retry time. */
  downUntil: "until {time}",
  /** How many reporting processes hold each state, when they differ. */
  mixedStates: "{down} down, {trial} trying again, {up} up",
  /** A last error with its time. */
  lastErrorAt: "{error} at {time}",
  /** No error seen. */
  noError: "None",
  /** The analytics panel's title. */
  panelTitle: "CAPTCHA",
  /** The outcomes chart's title. */
  outcomesTitle: "Checks by provider",
  /** The outcomes chart's columns. */
  colOutcomes: "Passed, failed, unavailable, escalated",
  /** The outcomes summary of one provider. */
  outcomesLine:
    "{provider}: {passed} passed, {failed} failed, {unavailable} unavailable, {escalated} escalated",
  /** No check in the range. */
  outcomesNone: "No CAPTCHA was checked in this range.",
  /** An outcome's name. */
  outcomePassed: "Passed",
  /** An outcome's name. */
  outcomeFailed: "Failed",
  /** An outcome's name. */
  outcomeUnavailable: "Unavailable",
  /** An outcome's name. */
  outcomeEscalated: "Escalated",
  /** The reasons chart's title. */
  reasonsTitle: "Failures and outages by reason",
  /** The reasons chart's columns. */
  colReason: "Provider and reason",
  /** A column. */
  colCount: "Count",
  /** No failure in the range. */
  reasonsNone: "No token failed and no provider was unavailable in this range.",
  /** A reason's label. */
  reasonLine: "{provider}: {reason}",
  /** The histogram's title. */
  scoresTitle: "Scores by action",
  /** Its hint. */
  scoresHint:
    "Each bar counts the answers up to its score. A key over its quota answers a flat 0.9 to everything.",
  /** No score in the range. */
  scoresNone: "No provider answered with a score in this range.",
  /** One histogram's name. */
  scoresOf: "{provider}, action {action}",
  /** One histogram's name, with no action. */
  scoresOfNoAction: "{provider}, no action",
  /** A histogram's column. */
  colBucket: "Score up to",
  /** One bucket's summary. */
  bucketLine: "up to {le}: {count}",
});
