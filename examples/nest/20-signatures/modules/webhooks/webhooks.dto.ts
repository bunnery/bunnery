/** What the webhook routes take and answer, as schemas, and their types. */
import { z } from "zod";

/** A payment event, as the partner sends it. */
export const PaymentEventDto = z.object({
  event: z.literal("payment.settled"),
  amount: z.number().int().positive(),
});
export type PaymentEvent = z.infer<typeof PaymentEventDto>;

/** What an accepted event is answered with. */
export const AcceptedDto = z.object({
  accepted: z.literal(true),
  from: z.string(),
  amount: z.number(),
});
export type Accepted = z.infer<typeof AcceptedDto>;

/** A refusal: the signature's code, and what was wrong. */
export const RefusedDto = z.object({
  code: z.string(),
  detail: z.string().optional(),
});
