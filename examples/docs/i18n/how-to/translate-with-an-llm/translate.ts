import { createI18n } from "@bunnery/i18n";
import { llmTranslator } from "@bunnery/i18n/llm";
import { SHOP } from "./messages";
import { complete } from "./model";

const i18n = createI18n({
  catalogues: [SHOP],
  locales: ["en", "de"],
  translate: llmTranslator({ name: "stand-in", complete }),
});

const de = i18n.forLocale("de");
await i18n.ready("de");

console.log(de.t(SHOP.hello, { name: "Ada" }));
console.log(de.t(SHOP.basket, { count: 3 }));
console.log("by:", i18n.provenance("de", "shop.hello")?.translator);
i18n.close();
