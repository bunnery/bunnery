/** The agents list's text. */
import { defineMessages } from "../../../kit/i18n";

/** The agents list's messages. */
export const AGENTS_TEXT = defineMessages("security.agents", {
  /** The screen's title, and the table's name read by screen readers. */
  title: "Agents",
  /** The button that opens a new agent's form, in the header and in the empty state. */
  newAgent: "New agent",
  /** Shown when the control plane serves no agents; `<code>` marks the option's name. */
  off: "This control plane serves no agents (its <code>agents</code> option is not set).",
  /** The error shown when the list could not be read. */
  readFailed: "The agents could not be read",
  /** The empty list's title. */
  emptyTitle: "No agent yet.",
  /** The empty list's explanation. */
  emptyDescription:
    "An agent runs beside a service, takes its signed policy bundle and reports what it decided.",
  /** The column of each agent's name. */
  colAgent: "Agent",
  /** The column of the service each agent serves. */
  colService: "Service",
  /** The column of each agent's state. */
  colState: "State",
  /** The column of each agent's last heartbeat. */
  colLastSeen: "Last heartbeat",
  /** The column of the bundle each agent last verified. */
  colBundle: "Bundle",
  /** The column of how many bans each agent holds. */
  colBans: "Bans held",
  /** The column of what each agent reported wrong. */
  colReported: "Reported",
  /** An agent's id after its name, when the two differ; `id` is the id. */
  agentId: "({id})",
  /** The bundle an agent last verified; `version` is its number, `key` the signing key's id ("?" when not reported). */
  bundle: "v{version} ({key})",
  /** The badge on a bundle past its expiry. */
  expired: "expired",
  /** An agent's warnings in force; `count` is how many. */
  warnings: "{count, plural, one {# warning} other {# warnings}}",
  /** The ban reports an agent dropped; `count` is how many. */
  dropped: "{count, plural, one {# ban report} other {# ban reports}} dropped",
  /** Both: `warnings` is how many warnings are in force, `dropped` how many ban reports were dropped. */
  warningsAndDropped:
    "{warnings, plural, one {# warning} other {# warnings}}, {dropped, plural, one {# ban report} other {# ban reports}} dropped",
  /** The pager's name, read by screen readers. */
  pagerLabel: "Agents pages",
});
