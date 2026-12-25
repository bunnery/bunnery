import type { RepeatableDto } from "../../api/types";
import { getText } from "../../../kit/i18n";
import { formatMs } from "./duration";
import { QUEUE_FORMAT_TEXT } from "./sharedText";

/** Most ids listed in a result toast; the rest are summarised. */
export const MAX_LISTED_IDS = 10;

/** Lists ids for a toast, capped at {@link MAX_LISTED_IDS}. */
export function listIds(ids: readonly string[]): string {
  const shown = ids.slice(0, MAX_LISTED_IDS).join(", ");
  const rest = ids.length - MAX_LISTED_IDS;
  return rest > 0
    ? getText(QUEUE_FORMAT_TEXT)("idsMore", { ids: shown, rest })
    : shown;
}

/** A series' schedule as text: `cron (tz)` or `every 5m`. */
export function describeSchedule(series: RepeatableDto): string {
  if (series.cron) {
    return series.tz ? `${series.cron} (${series.tz})` : series.cron;
  }
  if (series.every !== undefined) {
    return getText(QUEUE_FORMAT_TEXT)("every", {
      interval: formatMs(series.every),
    });
  }
  return "—";
}
