import { defineMessages } from "@bunnery/i18n";

// The shop's English, written once. Each comment is a note for translators.
export const SHOP = defineMessages("shop", {
  /** Greets the visitor by first name. */
  hello: "Hello, {name}!",
  /** How many items are in the basket. */
  basket: "{count, plural, one {# item} other {# items}} in your basket",
});
