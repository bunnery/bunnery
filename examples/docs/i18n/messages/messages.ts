import { createI18n, defineMessages } from "@bunnery/i18n";

// The English, written once. Each comment is a note for translators.
export const ORDER = defineMessages("order", {
  /** How many items the order holds. */
  items: "{count, plural, =0 {No items} one {# item} other {# items}}",
  /** Who shipped it; role is "driver" or "shop". */
  shipped:
    "{role, select, driver {Your driver} shop {The shop} other {Someone}} shipped it",
  /** The price, already written with its currency: "€19.99". */
  total: "Total: {amount}",
  /** How many people bought it this week, a large number. */
  bought: "{people, number, compact} people bought this",
  /** When it arrives; day is a date. */
  arrives: "It arrives on {day, date, long}",
  /** A link to the terms, around the words that are the link. */
  terms: "Read the <link>terms of sale</link>",
});

export const i18n = createI18n({
  catalogues: [ORDER],
  messages: {
    pl: {
      "order.items":
        "{count, plural, =0 {Brak produktów} one {# produkt} few {# produkty} many {# produktów} other {# produktu}}",
      "order.total": "Razem: {amount}",
    },
  },
});
