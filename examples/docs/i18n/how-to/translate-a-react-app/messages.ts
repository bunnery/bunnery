import { createI18n, defineMessages } from "@bunnery/i18n";

// The shop's English, written once. Each comment is a note for translators.
export const SHOP = defineMessages("shop", {
  /** Greets the visitor by first name. */
  hello: "Hello, {name}!",
  /** How many items are in the basket. */
  basket: "{count, plural, one {# item} other {# items}} in your basket",
  /** A link to the terms, around the words that are the link. */
  terms: "Read the <link>terms of sale</link>",
});

export const i18n = createI18n({
  catalogues: [SHOP],
  messages: {
    fr: {
      "shop.hello": "Bonjour, {name} !",
      "shop.basket":
        "{count, plural, one {# article} other {# articles}} dans votre panier",
      "shop.terms": "Lisez les <link>conditions de vente</link>",
    },
  },
});
