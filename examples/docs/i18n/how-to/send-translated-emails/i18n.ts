import { createI18n } from "@bunnery/i18n";
import { fakeTranslator } from "@bunnery/i18n/testing";
import { MAIL } from "./messages";

export const i18n = createI18n({
  catalogues: [MAIL],
  locales: ["en", "fr", "de"],
  messages: {
    // The French is read from its file the first time it is needed.
    fr: () => Bun.file("locales/fr.json").text(),
  },
  // The German has no file: a machine translates it. This stand-in puts
  // "de: " before the English; use deeplTranslator() or llmTranslator().
  translate: fakeTranslator(),
});
