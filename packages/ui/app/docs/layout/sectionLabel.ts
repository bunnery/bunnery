/**
 * A section's name in the language shown, keyed by its id, for the
 * `shell: "tabs"` bar and a host's side menu (`onSectionLabels`). The
 * English is `DOCS_SECTIONS`' `label`; a section id without a message here
 * does not compile.
 */
import type { DocsSection } from "../../../lib/docs/browser/sections";
import type { SectionLabelsSource } from "../../kit/hostReportStore";
import { useCallback, useMemo } from "react";
import { DOCS_SECTIONS } from "../../../lib/docs/browser/sections";
import { defineMessages, useText } from "../../kit/i18n";

/** Each section's name, keyed by its id. */
export const SECTION_TEXT = defineMessages("docs.sections", {
  /** The HTTP reference: an OpenAPI document's operations. */
  http: "HTTP API",
  /** The WebSocket reference: an AsyncAPI document's channels and messages. */
  ws: "WebSocket API",
});

/** A function giving a section's name, by its id, in the locale shown. */
export function useSectionLabel(): (id: DocsSection["id"]) => string {
  const t = useText(SECTION_TEXT);
  return useCallback((id) => t(id), [t]);
}

/** Every section's name in the locale shown, by its id: what a host's side menu is told. */
function useSectionLabels(): Readonly<Record<DocsSection["id"], string>> {
  const label = useSectionLabel();
  return useMemo(
    () =>
      Object.freeze(
        Object.fromEntries(
          DOCS_SECTIONS.map((section) => [section.id, label(section.id)]),
        ) as Record<DocsSection["id"], string>,
      ),
    [label],
  );
}

/** The docs viewer's section names, for a mount's `sectionLabels()` and the host's `onSectionLabels`. */
export const DOCS_SECTION_LABELS: SectionLabelsSource = {
  english: Object.freeze(
    Object.fromEntries(
      DOCS_SECTIONS.map((section) => [section.id, section.label]),
    ),
  ),
  use: useSectionLabels,
};
