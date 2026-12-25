/** How the analytics page groups decisions' actions (PR-U2). */
import type { ChartSeries, ChartTone } from "../../kit/charts/chart";
import type { ANALYTICS_SERIES_TEXT } from "./seriesText";

/** A chart series whose label is its message in {@link ANALYTICS_SERIES_TEXT}, looked up where it is shown. */
export interface ActionSeries extends Omit<ChartSeries, "label"> {
  /** Its label's message. */
  readonly label: keyof typeof ANALYTICS_SERIES_TEXT.messages;
}

/** The actions that refuse a request. */
export const REFUSING = new Set(["block", "ban", "drop"]);

/** An action's group on the charts. */
export function actionGroup(
  action: string,
): "allow" | "log" | "delay" | "challenge" | "block" {
  if (REFUSING.has(action)) return "block";
  if (action === "captcha") return "challenge";
  if (action === "challenge" || action === "delay" || action === "allow")
    return action;
  return "log";
}

/** The traffic chart's series, bottom first (each label a message's key). */
export const ACTION_SERIES: readonly ActionSeries[] = [
  { key: "allow", label: "allow", tone: "allow" },
  { key: "log", label: "log", tone: "log" },
  { key: "delay", label: "delay", tone: "delay" },
  { key: "challenge", label: "challenge", tone: "challenge" },
  { key: "block", label: "block", tone: "block" },
];

/** An action group's tone. */
export function toneOf(group: string): ChartTone {
  return ACTION_SERIES.find((series) => series.key === group)?.tone ?? "other";
}

/** Whether a rule id looks like a Tor class's (its id names `tor`). */
export function isTorRule(rule: string): boolean {
  return /(?:^|[:._-])tor(?:[:._-]|$)/i.test(rule);
}

/** Whether a rule is a request rule or a managed probe (a "pattern refusal"). */
export function isPatternRule(rule: string): boolean {
  return rule.startsWith("rule:") || rule.startsWith("probe:");
}
