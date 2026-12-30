/**
 * A UI's section names in a host's language, for a host's own side menu:
 * what `jobsSectionLabels`, `securitySectionLabels` and `docsSectionLabels`
 * (each in its `/<ui>/browser` entry) are built on. Browser-safe: a pure
 * function over the sections' English and one locale's messages.
 */
import type { UiSection } from "./sections";
import { createTranslator, translationProblem } from "./i18n/translate";

/** One locale's messages, by full key, as a host gives them under `messages[locale]`. */
export interface SectionMessages {
  readonly [key: string]: string | undefined;
}

/**
 * Each section's name, by its id: the message at `<namespace>.<id>` in
 * `messages` formatted as the UI formats it (ICU MessageFormat), or the
 * section's English `label` where `messages` has none or it does not fit
 * (it does not parse, or names an argument or a tag; skipped with one
 * console warning naming `fn` and the key, as the UI skips it).
 */
export function sectionLabelsOf<S extends UiSection>(
  fn: string,
  sections: readonly S[],
  namespace: string,
  messages: SectionMessages | undefined,
): Readonly<Record<S["id"], string>> {
  const fitting: Record<string, string> = {};
  for (const section of sections) {
    const key = `${namespace}.${section.id}`;
    const message = messages?.[key];
    if (message === undefined) continue;
    const problem = translationProblem(section.label, message);
    if (problem === undefined) fitting[key] = message;
    else
      console.warn(
        `@bunnery/ui: ${fn}: the message ${key} is not used: ${problem}`,
      );
  }
  // The locale shapes only plurals, numbers and dates, which a section's name has none of.
  const t = createTranslator({ locale: "en", layers: [fitting] });
  const labels: Partial<Record<S["id"], string>> = {};
  for (const section of sections) {
    const id: S["id"] = section.id;
    labels[id] = t.text(`${namespace}.${id}`, section.label);
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- every section's label: the loop above sets one for each id in `sections`, which is S["id"]'s list
  return Object.freeze(labels as Record<S["id"], string>);
}
