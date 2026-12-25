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
