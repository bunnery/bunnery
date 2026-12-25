/** The jobs UI's frame: the section nav, the theme toggle and the keyboard shortcuts. */
import { defineMessages } from "../../kit/i18n";

/** The frame's messages. */
export const LAYOUT_TEXT = defineMessages("jobs.layout", {
  /** The chips' group name, read by screen readers. */
  chips: "API",
  /** The namespace chip's label. */
  chipNamespace: "namespace",
  /** The driver chip's label. */
  chipDriver: "driver",
  /** The mode chip's label. */
  chipMode: "mode",
  /** The read-only chip's label. */
  chipReadOnly: "read-only",
  /** The read-only chip's value. */
  chipYes: "yes",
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
  /** The theme toggle's hover text; `theme` is a theme's name. */
  themeTitle: "Theme: {theme}",
  /** The theme toggle's name for screen readers; `theme` and `next` are themes' names. */
  themeLabel: "Theme: {theme}. Switch to {next}.",
  /** The keyboard shortcuts dialog's title. */
  shortcutsTitle: "Keyboard shortcuts",
  /** The keyboard shortcuts dialog's description. */
  shortcutsDescription: "Shortcuts do nothing while you type in a field.",
  /** What `/` does. */
  shortcutSearch: "Focus the screen's search box",
  /** What `?` does. */
  shortcutHelp: "Show these shortcuts",
  /** What Esc does. */
  shortcutClose: "Close a dialog",
  /** What the arrow keys, Home and End do on tabs. */
  shortcutTabs: "Move between tabs (queue states, panels)",
  /** What the arrow keys, Home and End do in the API docs. */
  shortcutDocs: "Move through the API docs sidebars (↓ from their search box)",
});
