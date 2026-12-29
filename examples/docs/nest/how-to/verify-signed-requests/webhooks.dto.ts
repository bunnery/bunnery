import { z } from "zod";

/** A payment event, as the sender sends it. */
export const paymentEvent = z.object({
  event: z.literal("payment.settled"),
  amount: z.number().int().positive(),
});

export type PaymentEventDto = z.infer<typeof paymentEvent>;
