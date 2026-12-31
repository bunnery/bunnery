import { createI18n, defineMessages } from "@bunnery/i18n";

export const SHOP = defineMessages("shop", {
  /** Greets the visitor by first name. */
  hello: "Hello, {name}!",
  /** How many items are in the basket. */
  basket: "{count, plural, one {# item} other {# items}} in your basket",
  /** The page's heading: it takes no argument. */
  title: "Your basket",
});

export const i18n = createI18n({ catalogues: [SHOP] });
