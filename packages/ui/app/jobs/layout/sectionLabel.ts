/**
 * A nav entry's name in the language shown, keyed by its id, for the nav
 * and the "section switched off" notice. The English is `JOBS_SECTIONS`'
 * `label`; an id without a message here does not compile. The catalogue
 * lives here rather than beside the layout's text: the nav is in the jobs
 * mount's shared chunk, and importing `text.ts` would carry the layout's
 * whole catalogue into it.
 */
import type { JobsSectionId } from "../../../lib/jobs/browser/sections";
import type { SectionLabelsSource } from "../../kit/hostReportStore";
import type { NavId } from "./nav";
import { useCallback, useMemo } from "react";
import { JOBS_SECTIONS } from "../../../lib/jobs/browser/sections";
import { defineMessages, useText } from "../../kit/i18n";

/**
 * Each nav entry's name, keyed by the section's id, and the API docs' two
 * children: the English is `JOBS_SECTIONS`' `label`, which stays the
 * contract a host's side menu reads.
 */
export const SECTION_TEXT = defineMessages("jobs.sections", {
  /** The overview section: the queues, runners and workers at a glance. */
  overview: "Overview",
  /** The queues section: every queue and its jobs. */
  queues: "Queues",
  /** The workers section: the processes taking jobs from the queues. */
  workers: "Workers",
  /** The summoning section: the compute a queue starts when work waits. */
  summoning: "Summoning",
  /** The providers section: the compute providers summoning can use. */
  providers: "Providers",
  /** The runners section: scripts run on a schedule or on demand. */
  runners: "Runners",
  /** The events section: the live feed of what happens. */
  events: "Events",
  /** The API docs section: the jobs API's own documentation. */
  docs: "API docs",
  /** Under API docs: the HTTP reference. */
  docsHttp: "HTTP API",
  /** Under API docs: the WebSocket reference. */
  docsWs: "WebSocket API",
});

/** The message of each nav id. */
const KEY_OF = {
  overview: "overview",
  queues: "queues",
  workers: "workers",
  summoning: "summoning",
  providers: "providers",
  runners: "runners",
  events: "events",
  docs: "docs",
  "docs-http": "docsHttp",
  "docs-ws": "docsWs",
} as const satisfies Record<NavId, keyof typeof SECTION_TEXT.messages>;

/** A function giving a nav entry's name, by its id, in the locale shown. */
export function useSectionLabel(): (id: NavId) => string {
  const t = useText(SECTION_TEXT);
  // Stable while the locale is, so a memo keyed on it (the nav) holds.
  return useCallback((id) => t(KEY_OF[id]), [t]);
}

/** Every section's name in the locale shown, by its id: what a host's side menu is told. */
function useSectionLabels(): Readonly<Record<JobsSectionId, string>> {
  const label = useSectionLabel();
  return useMemo(
    () =>
      Object.freeze(
        Object.fromEntries(
          JOBS_SECTIONS.map((section) => [section.id, label(section.id)]),
        ) as Record<JobsSectionId, string>,
      ),
    [label],
  );
}

/** The jobs UI's section names, for a mount's `sectionLabels()` and the host's `onSectionLabels`. */
export const JOBS_SECTION_LABELS: SectionLabelsSource = {
  english: Object.freeze(
    Object.fromEntries(
      JOBS_SECTIONS.map((section) => [section.id, section.label]),
    ),
  ),
  use: useSectionLabels,
};
