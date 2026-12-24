/** English in the entry, every other locale a chunk loaded on demand (the tree-shaking probe). */
import { createTranslator, type Translation } from "./i18n";
import { en, type EnMessages } from "./en";
const LOCALES = {
  fr: () => import("./fr").then((m) => m.fr),
  ar: () => import("./ar").then((m) => m.ar),
} satisfies Record<string, () => Promise<Translation<EnMessages>>>;
export async function translator(locale: string) {
  const load = LOCALES[locale as keyof typeof LOCALES];
  return createTranslator(locale, en, load ? await load() : {});
}
