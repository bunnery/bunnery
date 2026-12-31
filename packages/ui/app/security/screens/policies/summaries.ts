/**
 * One-line summaries of the policy's keyed items, for the editor's tables.
 */
import type { JsonObject, PolicyJson } from "./paths";
import { getText } from "../../../kit/i18n";
import { POLICY_SUMMARIES_TEXT } from "./text";

/** A value as written: a string or a number as it is, anything else as JSON. */
function text(value: PolicyJson | undefined): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : JSON.stringify(value ?? "?");
}

/** A limit in a line: `100 per 1m by ip|route on POST /login`. */
export function limitSummary(item: JsonObject): string {
  const t = getText(POLICY_SUMMARIES_TEXT);
  const key = Array.isArray(item.key)
    ? item.key.map(text).join("|")
    : text(item.key ?? "ip");
  const args = { limit: text(item.limit), window: text(item.window), key };
  return Array.isArray(item.routes)
    ? t("limitOn", { ...args, routes: item.routes.map(text).join(", ") })
    : t("limit", args);
}

/** A counted rule in a line: `3 × probe.hit in 1m → ban 1h`. */
export function countedSummary(item: JsonObject): string {
  const t = getText(POLICY_SUMMARIES_TEXT);
  const action = typeof item.action === "string" ? item.action : "ban";
  const args = {
    threshold: text(item.threshold),
    event: text(item.event),
    window: text(item.window),
    action,
  };
  return item.duration === null
    ? t("countedUntilLifted", args)
    : item.duration === undefined
      ? t("counted", args)
      : t("countedFor", { ...args, duration: text(item.duration) });
}
