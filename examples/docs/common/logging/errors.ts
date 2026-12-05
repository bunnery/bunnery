import { createLogger } from "@kingsleyweb/bun-common";

const logger = createLogger({ name: "payments" });

try {
  throw new Error("Card declined");
} catch (error) {
  logger.error("Payment failed", { error, order: "42" });
}
