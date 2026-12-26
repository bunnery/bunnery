import { createI18n } from "@bunnery/i18n";
import { deeplTranslator } from "@bunnery/i18n/deepl";
import { SHOP } from "./messages";

const i18n = createI18n({
  catalogues: [SHOP],
  locales: ["en", "de"],
  translate: deeplTranslator({
    apiKey: Bun.env.DEEPL_API_KEY!,
    // Leave endpoint out for DeepL itself; it is picked from the key.
    endpoint: Bun.env.DEEPL_ENDPOINT,
    formality: "less",
  }),
});

await i18n.ready("de");
const { t } = i18n.forLocale("de");
console.log(t(SHOP.hello, { name: "Ada" }));
console.log(t(SHOP.basket, { count: 1 }), "/", t(SHOP.basket, { count: 3 }));
i18n.close();
