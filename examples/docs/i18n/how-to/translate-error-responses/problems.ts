import { defineMessages } from "@bunnery/i18n";

// Each error's title by its code, and its detail under <code>_detail.
// An argument is a member of the error answer.
export const PROBLEMS = defineMessages("problems", {
  NOT_FOUND: "Not found",
  NOT_FOUND_detail: "Nothing is at {instance}",
  OUT_OF_STOCK: "Out of stock",
  OUT_OF_STOCK_detail: "{item} is sold out",
});
