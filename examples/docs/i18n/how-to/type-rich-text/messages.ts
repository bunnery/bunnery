import { createI18n, defineMessages } from "@bunnery/i18n";

// The English, with tags around the words a renderer wraps.
export const CHECKOUT = defineMessages("checkout", {
  /** A link to the terms, around the words that are the link. */
  terms: "By paying you accept the <link>terms of sale</link>.",
  /** A reminder, with the date in bold. */
  ships: "Your order ships on <b>{day}</b>.",
});

export const i18n = createI18n({
  catalogues: [CHECKOUT],
  messages: {
    fr: {
      "checkout.terms":
        "En payant, vous acceptez les <link>conditions de vente</link>.",
      "checkout.ships": "Votre commande part le <b>{day}</b>.",
    },
  },
});
