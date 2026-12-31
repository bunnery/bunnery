import { defineMessages } from "@bunnery/i18n";

export const CART = defineMessages("cart", {
  /** The cart page's heading. */
  title: "Your cart",
  /** count is how many items are in the cart. */
  items: "{count, plural, one {# item} other {# items}}",
  /** A button. Keep it short: it sits beside the total. */
  checkout: "Check out",
});
