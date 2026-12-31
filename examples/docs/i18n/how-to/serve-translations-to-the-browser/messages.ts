import { defineMessages } from "@bunnery/i18n";

// Shared by the server and the page: the page has the English in its
// bundle, and fetches only the other languages.
export const SHOP = defineMessages("shop", {
  /** Greets the visitor by first name. */
  hello: "Hello, {name}!",
  /** How many items are in the basket. */
  basket: "{count, plural, one {# item} other {# items}} in your basket",
});
