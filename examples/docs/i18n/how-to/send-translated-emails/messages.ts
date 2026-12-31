import { defineMessages } from "@bunnery/i18n";

// The e-mail's English. Each comment is a note for translators.
export const MAIL = defineMessages("mail", {
  /** The subject of the e-mail sent when an order ships. */
  subject: "Your order {order} has shipped",
  /** The e-mail's first line. count is how many parcels are on the way. */
  body: "Hello {name}, {count, plural, one {# parcel is} other {# parcels are}} on the way.",
});
