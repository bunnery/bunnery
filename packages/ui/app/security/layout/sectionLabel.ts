/**
 * A section's name in the language shown, keyed by its id, for the nav and
 * the "section switched off" notice. The English is `SECURITY_SECTIONS`'
 * `label`; a section id without a message here does not compile.
 */
import type { Section } from "./nav";
import { useText } from "../../kit/i18n";
import { SECTION_TEXT } from "./text";

/** A function giving a section's name in the locale shown. */
export function useSectionLabel(): (section: Section) => string {
  const t = useText(SECTION_TEXT);
  return (section) => t(section.id);
}
