/**
 * A section's name in the language shown, keyed by its id, for the nav, the
 * "section switched off" notice and a host's side menu (`onSectionLabels`).
 * The English is `SECURITY_SECTIONS`' `label`; a section id without a
 * message here does not compile.
 */
import type { SecurityUiSectionId } from "../../../lib/security/browser/sections";
import type { SectionLabelsSource } from "../../kit/hostReportStore";
import type { Section } from "./nav";
import { useCallback, useMemo } from "react";
import { SECURITY_SECTIONS } from "../../../lib/security/browser/sections";
import { useText } from "../../kit/i18n";
import { SECTION_TEXT } from "./text";

/** A function giving a section's name in the locale shown. */
export function useSectionLabel(): (section: Section) => string {
  const t = useText(SECTION_TEXT);
  // Stable while the locale is, so a memo keyed on it holds.
  return useCallback((section) => t(section.id), [t]);
}

/** Every section's name in the locale shown, by its id: what a host's side menu is told. */
function useSectionLabels(): Readonly<Record<SecurityUiSectionId, string>> {
  const t = useText(SECTION_TEXT);
  return useMemo(
    () =>
      Object.freeze(
        Object.fromEntries(
          SECURITY_SECTIONS.map((section) => [section.id, t(section.id)]),
        ) as Record<SecurityUiSectionId, string>,
      ),
    [t],
  );
}

/** The security UI's section names, for a mount's `sectionLabels()` and the host's `onSectionLabels`. */
export const SECURITY_SECTION_LABELS: SectionLabelsSource = {
  english: Object.freeze(
    Object.fromEntries(
      SECURITY_SECTIONS.map((section) => [section.id, section.label]),
    ),
  ),
  use: useSectionLabels,
};
