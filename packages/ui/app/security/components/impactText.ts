/** The impact estimate's words (`ImpactSummary.tsx`). */
import { defineMessages } from "../../kit/i18n";

/** The impact estimate's messages. */
export const IMPACT_TEXT = defineMessages("security.impact", {
  /** How much was replayed; `events` is the number of stored events, `services` the number of services they were replayed on (none named when 0). */
  replayed:
    "Replayed {events, number} stored events{services, plural, =0 {} one { on # service} other { on # services}}.",
  /** Shown when no request would be decided differently. */
  noChange: "No decision would change.",
  /** One decision class that would change; `count` is how many requests, `from` and `to` the decisions before and after. */
  transition: "{count, number}: {from} → {to}",
});
