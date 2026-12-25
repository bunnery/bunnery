/**
 * The words of a demand reading's figures: their labels, what each counts,
 * and how a lower bound or an approximation is said. Apart from the panel's
 * own text, since the Overview shows these figures too and loads with the
 * first page.
 */
import { defineMessages } from "../../../../../kit/i18n";

/** A demand reading's figures, as the Demand panel and the Overview show them. */
export const DEMAND_TEXT = defineMessages("jobs.demand", {
  /** The tooltip of a figure that is a lower bound, because a count reached the backend's cap. */
  atLeastHint:
    "At least this many: a count reached the backend's cap, so the figures are lower bounds.",
  /** The tooltip of a figure the backend's fallback approximated. */
  approximateHint:
    "Approximate: this backend cannot count demand directly, so the figure is right as a trigger but not as a count.",
  /** The label of the demand figure. */
  demandLabel: "Demand",
  /** What the demand figure counts. */
  demandHint:
    "Work a worker could claim now: waiting, due now and stalled. 0 while the queue is paused. Point a launch-style scaler (a KEDA ScaledJob, an ACA event job) here.",
  /** The label of the outstanding figure. */
  outstandingLabel: "Outstanding",
  /** What the outstanding figure counts. */
  outstandingHint:
    "Every unfinished job, each once: demand plus the jobs being worked on. It stays above 0 while a worker is busy on a long job. 0 while paused. Point a scale-style scaler (a KEDA ScaledObject) here.",
  /** The label of the waiting figure. */
  waitingLabel: "Waiting",
  /** What the waiting figure counts. */
  waitingHint: "Jobs in waiting.",
  /** The label of the due-now figure. */
  dueNowLabel: "Due now",
  /** What the due-now figure counts. */
  dueNowHint:
    "Delayed jobs and pending retries whose time has passed, not yet promoted to waiting.",
  /** The label of the stalled figure. */
  stalledLabel: "Stalled",
  /** What the stalled figure counts. */
  stalledHint:
    "Active jobs whose worker died holding them: what the stalled sweep would recover now.",
  /** The label of the active figure. */
  activeLabel: "Active",
  /** What the active figure counts. */
  activeHint: "Jobs being worked on, stalled ones included.",
});
