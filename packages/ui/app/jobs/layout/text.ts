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

/** The header's live badge's words (`liveStatusInfo.ts`). */
export const LIVE_TEXT = defineMessages("jobs.live", {
  /** The badge while live updates are on. */
  live: "Live",
  /** The badge while the first connection is made. */
  connecting: "Connecting…",
  /** The badge while a dropped connection is made again. */
  reconnecting: "Reconnecting…",
  /** The badge while the screens poll instead; `seconds` is how often. */
  polling: "Polling {seconds}s",
  /** The badge of a UI that shows documentation only. */
  off: "Live off",
  /** Its hover text there. */
  offTitle:
    "Live updates are off: this UI shows documentation only, and nothing on it refreshes.",
  /** A warning after the badge's text: the backend's events are only its own process's (`events: "local"`). */
  warnLocal: "events: local",
  /** A warning after the badge's text: the producers do not publish events (`publishing: false`). */
  warnNotPublishing: "publishing: no",
  /** The hover text's last sentences, what the backend reports: `events` is `push`, `poll` or `local`, `publishing` is `yes`, `no` or `unknown`. */
  backend:
    "The backend reports that {events, select, push {events are pushed across processes (near real time)} poll {events are read from the backend on an interval, across processes} other {events are only seen from the API's own process}}. Producers publishing events: {publishing, select, yes {yes} no {no} other {unknown}}.",
  /** The hover text while live; `backend` is the backend's sentences. */
  liveTitle:
    "Live updates are on: events from the API's socket refresh the screens as things change, with a slow poll as a safety net. {backend}",
  /** The hover text while connecting; `seconds` is how often the screens refresh meanwhile, `backend` the backend's sentences. */
  connectingTitle:
    "Connecting to the API's live updates; until then, screens refresh every {seconds} seconds. {backend}",
  /** The hover text while reconnecting; `seconds` is how often the screens refresh meanwhile, `detail` why it dropped (a sentence, or empty), `backend` the backend's sentences. */
  reconnectingTitle:
    "Live updates dropped and will reconnect; meanwhile screens refresh every {seconds} seconds.{detail} {backend}",
  /** The hover text when the API refused live updates; `seconds` is how often the screens refresh, `detail` why (a sentence, or empty), `backend` the backend's sentences. */
  refusedTitle:
    "The API refused live updates; screens refresh every {seconds} seconds. Reload to try again.{detail} {backend}",
  /** The hover text when live updates are off; `seconds` is how often the screens refresh, `detail` why (a sentence, or empty), `backend` the backend's sentences. */
  pollingTitle:
    "Live updates are off; screens refresh every {seconds} seconds.{detail} {backend}",
});
