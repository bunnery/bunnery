/**
 * The English of the `18-i18n` examples, and the instance holding their
 * French: what an app keeps in its own `i18n` folder.
 */
import { createI18n, defineMessages } from "@bunnery/i18n";

/** The basket's text. */
export const BASKET = defineMessages("basket", {
  /** How many items are in the basket. */
  items: "{count, plural, one {# item} other {# items}}",
});

/** The shipping e-mail's text. */
export const MAIL = defineMessages("mail", {
  /** The subject of the e-mail; order is the order's number. */
  subject: "Order {order} has shipped",
});

/** Error texts by the `code` of an error answer. */
export const PROBLEMS = defineMessages("problems", {
  /** The title of the answer when a basket does not exist. */
  BASKET_NOT_FOUND: "Basket not found",
  /** Its detail; instance is the address asked for. */
  BASKET_NOT_FOUND_detail: "No basket is at {instance}",
});

/** The app's instance: English, and a French translation. */
export const i18n = createI18n({
  catalogues: [BASKET, MAIL, PROBLEMS],
  messages: {
    fr: {
      "basket.items":
        "{count, plural, one {# article} many {# d’articles} other {# articles}}",
      "problems.BASKET_NOT_FOUND": "Panier introuvable",
      "problems.BASKET_NOT_FOUND_detail": "Aucun panier à {instance}",
    },
    // Loaded later, the way a translation service would answer.
    de: async () => ({ "mail.subject": "Bestellung {order} wurde versandt" }),
  },
});
