import { createI18n, defineMessages } from "@bunnery/i18n";

export const CHECKOUT = defineMessages("checkout", {
  /** Under the pay button. The link opens the terms of sale. */
  terms: "By paying you accept the <link>terms of sale</link>.",
  /** Shown before an order is cancelled; name is the customer's. */
  cancel: "<b>Careful, {name}:</b> this cannot be undone.",
});

export const i18n = createI18n({
  catalogues: [CHECKOUT],
  messages: {
    fr: {
      // The translator moves the tags where French needs them.
      "checkout.terms":
        "En payant, vous acceptez les <link>conditions de vente</link>.",
      "checkout.cancel": "<b>Attention, {name} :</b> c'est définitif.",
    },
  },
});
