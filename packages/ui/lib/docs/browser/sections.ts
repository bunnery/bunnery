/**
 * The docs viewer's sections: its HTTP and WebSocket references, neither
 * needing a permission of its own (reaching the viewer is the gate). The viewer
 * serves one document, so it shows only the section matching that document's
 * kind (`app/docs/layout/sections.ts`); a host that knows the kind does the
 * same.
 */
import type { DocsUiMessageKey } from "./messages.gen";
import type { UiSection } from "../../kit/browser/sections";
import { sectionLabelsOf } from "../../kit/browser/sectionLabels";

/** The docs viewer's sections, in order. */
export const DOCS_SECTIONS = Object.freeze([
  { id: "http", label: "HTTP API", path: "/http", needs: null },
  { id: "ws", label: "WebSocket API", path: "/ws", needs: null },
] as const satisfies readonly UiSection[]);

/** One of {@link DOCS_SECTIONS}. */
export type DocsSection = (typeof DOCS_SECTIONS)[number];

/**
 * Each section's name in a language a host shows, by its id, for a side menu
 * of its own beside a mounted viewer: the message at `docs.sections.<id>` in
 * `messages` (one locale's, as given under the `messages` option's
 * `[locale]`), formatted as the viewer formats it, or the section's English
 * `label` where `messages` has none or the message does not fit (skipped
 * with one console warning, as the viewer skips it). A mounted viewer's
 * `sectionLabels()` and `onSectionLabels` give the names it shows, its
 * built-in, loaded and machine-translated text included.
 *
 * @param messages One locale's messages for the docs viewer. Default: none, the English.
 */
export function docsSectionLabels(messages?: {
  readonly [K in DocsUiMessageKey]?: string;
}): Readonly<Record<DocsSection["id"], string>> {
  return sectionLabelsOf(
    "docsSectionLabels",
    DOCS_SECTIONS,
    "docs.sections",
    messages,
  );
}
