import { createI18n, defineMessages } from "@bunnery/i18n";

// The English, written once. Each comment is a note for translators.
export const BASKET = defineMessages("basket", {
  /** How many items are in the basket. */
  items: "{count, plural, one {# item} other {# items}}",
});

// Error texts, by the code of an error answer.
export const PROBLEMS = defineMessages("problems", {
  /** The title of the answer when a basket does not exist. */
  BASKET_NOT_FOUND: "Basket not found",
  /** Its detail; basket is the basket's id. */
  BASKET_NOT_FOUND_detail: "There is no basket {basket}",
});

export const i18n = createI18n({
  catalogues: [BASKET, PROBLEMS],
  locales: ["en", "fr"],
  messages: {
    fr: {
      "basket.items": "{count, plural, one {# article} other {# articles}}",
      "problems.BASKET_NOT_FOUND": "Panier introuvable",
      "problems.BASKET_NOT_FOUND_detail": "Aucun panier {basket}",
    },
  },
});
