import type { I18nStore, MachineTranslator } from "@bunnery/i18n";
import { createI18n } from "@bunnery/i18n";
import { SHOP } from "./messages";

/** The app's languages, with the translator and store it is given. */
export function createShopI18n(options: {
  translate: MachineTranslator;
  store?: I18nStore;
}) {
  return createI18n({
    catalogues: [SHOP],
    locales: ["en", "de"],
    translate: options.translate,
    cache: { store: options.store },
  });
}
