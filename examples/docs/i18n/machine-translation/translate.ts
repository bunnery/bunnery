import { createI18n, defineMessages } from "@bunnery/i18n";

const SHOP = defineMessages("shop", {
  /** Greets the visitor by first name. */
  hello: "Hello, {name}!",
  /** Thanks the visitor for an order. */
  thanks: "Thank you for your order",
});

/** A stand-in for a translation service: it knows two sentences. */
const service: Record<string, string> = {
  "Hello, {name}!": "Hallo, {name}!",
  "Thank you for your order": "Danke für Ihre {order}",
};
let calls = 0;

const i18n = createI18n({
  catalogues: [SHOP],
  locales: ["en", "de", "fr"],
  messages: { fr: { "shop.hello": "Bonjour, {name} !" } },
  translate: async ({ lang, enValue }) => {
    calls++;
    console.log(`  asked the service for ${lang}: ${enValue}`);
    return service[enValue] ?? enValue;
  },
});

const de = i18n.forLocale("de");
console.log("at once:", de.t(SHOP.hello, { name: "Ada" }));
await i18n.ready("de");
console.log("once translated:", de.t(SHOP.hello, { name: "Ada" }));
console.log("refused:", de.t(SHOP.thanks));
console.log("made by:", i18n.provenance("de", "shop.hello")?.source);

const fr = i18n.forLocale("fr");
await i18n.ready("fr", { catalogues: [SHOP] });
console.log("French, by a person:", fr.t(SHOP.hello, { name: "Ada" }));
console.log("calls to the service:", calls);
i18n.close();
