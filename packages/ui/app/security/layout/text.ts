/** The security UI's frame: the skip link, the section nav, the theme toggle, the operator and break-glass badges. */
import { defineMessages } from "../../kit/i18n";

/** The frame's messages. */
export const LAYOUT_TEXT = defineMessages("security.layout", {
  /** The skip link to the main content. */
  skip: "Skip to content",
  /** The section nav's name, read by screen readers. */
  sections: "Sections",
  /** A theme's name: follow the system's setting. */
  themeSystem: "System",
  /** A theme's name: always light. */
  themeLight: "Light",
  /** A theme's name: always dark. */
  themeDark: "Dark",
  /** The theme toggle's visible prefix, before the current theme's name. */
  themePrefix: "Theme:",
  /** The theme toggle's name for screen readers; `theme` and `next` are themes' names. */
  themeLabel: "Theme: {theme}. Switch to {next}.",
  /** The operator badge's hover text; `operator` is who is signed in (with who acts for them, when someone does). */
  signedInAs: "Signed in as {operator}",
  /** The operator badge's hover text while someone acts for the operator; `realActor` is who is at the keyboard, `operator` who they act for. */
  actingFor:
    "You are {realActor}, acting for {operator}: every change is recorded with both of you, and another operator decides what either of you asked.",
  /** The break-glass badge, while a break-glass session lasts; `until` is when it ends. */
  breakGlassUntil: "Break-glass session until {until, time, medium}",
  /** The break-glass badge's hover text. */
  breakGlassTitle:
    "Every action is recorded as the break-glass account's and alerted.",
});

/**
 * Each section's name in the nav, keyed by the section's id: the English is
 * `SECURITY_SECTIONS`' `label`, which stays the contract a host's side menu
 * reads.
 */
export const SECTION_TEXT = defineMessages("security.sections", {
  /** The analytics section: traffic, outcomes and offenders at a glance. */
  analytics: "Analytics",
  /** The services section: the services and groups the policy protects. */
  services: "Services",
  /** The policies section: the policy and its versions. */
  policies: "Policies",
  /** The rules section: the request rules. */
  rules: "Rules",
  /** The lists section: allow and deny lists. */
  lists: "Lists",
  /** The bans section: manual and automatic bans. */
  bans: "Bans",
  /** The events section: the decisions recorded. */
  events: "Events",
  /** The audit section: the log of every change. */
  audit: "Audit",
  /** The approvals section: changes waiting for a second operator. */
  approvals: "Approvals",
  /** The agents section: the services' agents. */
  agents: "Agents",
  /** The partners section: the partner registry's clients, credentials and gateway settings. */
  partners: "Partners",
  /** The alerts section: alert rules and open alerts. */
  alerts: "Alerts",
  /** The sessions section: the idle timeout's setting. */
  sessions: "Sessions",
  /** The API reference section: the security API's own documentation. */
  api: "API reference",
});
