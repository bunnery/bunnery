/** How the charts name the groups of decisions' actions. */
import { defineMessages } from "../../kit/i18n";

/** The traffic chart's series, in its legend and its table. */
export const ANALYTICS_SERIES_TEXT = defineMessages(
  "security.analyticsSeries",
  {
    /** Requests let through. */
    allow: "Allowed",
    /** Requests logged or tagged, and let through. */
    log: "Logged or tagged",
    /** Requests slowed down. */
    delay: "Delayed",
    /** Requests that had to pass a challenge, or were asked for a CAPTCHA token. */
    challenge: "Challenged or asked for a CAPTCHA",
    /** Requests refused (blocked, banned or dropped). */
    block: "Blocked",
    /** What rules in dry run would have refused. */
    dryRun: "Would block (dry run)",
  },
);
