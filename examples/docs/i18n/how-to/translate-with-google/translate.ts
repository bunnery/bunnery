import { createI18n } from "@bunnery/i18n";
import { googleTranslator } from "./google";
import { ORDER } from "./messages";

const i18n = createI18n({
  catalogues: [ORDER],
  locales: ["en", "fr"],
  translate: googleTranslator({
    apiKey: Bun.env.GOOGLE_API_KEY!,
    // Leave endpoint out for Google itself.
    endpoint: Bun.env.GOOGLE_TRANSLATE_ENDPOINT,
  }),
});

await i18n.ready("fr");
const { t } = i18n.forLocale("fr");
console.log(t(ORDER.hello, { name: "Ada" }));
console.log(t(ORDER.shipped, { day: "lundi" }));
console.log("by:", i18n.provenance("fr", "order.hello")?.translator);
i18n.close();
