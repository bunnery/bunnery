import { defineMessages } from "@bunnery/i18n";

export const ORDER = defineMessages("order", {
  /** Greets the customer by first name. */
  hello: "Hello, {name}!",
  /** Says the parcel has left; day is a weekday. */
  shipped: "Your parcel left on {day} & it's on its way.",
});
