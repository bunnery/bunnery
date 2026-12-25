/** A policy's mode in a few words, as the services list shows it. */
import { defineMessages } from "../../../kit/i18n";

/** The services list's mode column's messages. */
export const SERVICE_FIGURES_TEXT = defineMessages("security.serviceFigures", {
  /** A policy that is off. */
  modeOff: "Off",
  /** A policy whose whole mode is dry run. */
  modeDryRun: "Dry run (all of it)",
  /** A policy enforced, with nothing in dry run. */
  modeEnforced: "Enforced",
  /** A policy enforced, with some items in dry run; `count` is how many items and sections run in dry run. */
  modeEnforcedDry: "Enforced, {count, number} in dry run",
});
