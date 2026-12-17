/** What the payments routes take and answer, as schemas, and their types. */
import { z } from "zod";

/** A payment, as the page sends it. The account is the one it is signed in to. */
export const PaymentDto = z.object({
  account: z.string().min(1),
  card: z.string().regex(/^[\w ]{12,}$/, "a card has at least 12 characters"),
});
export type Payment = z.infer<typeof PaymentDto>;

/** What a payment is answered with. */
export const ReceiptDto = z.object({ id: z.string(), last4: z.string() });
export type Receipt = z.infer<typeof ReceiptDto>;

/** The path of one payment. */
export const PaymentParamsDto = z.object({ id: z.string() });

/** One encrypted value in a plain body. */
export const CardDto = z.object({ card: z.string() });
export type Card = z.infer<typeof CardDto>;

/** How long the card is that was opened. */
export const CardLengthDto = z.object({ length: z.number() });
export type CardLength = z.infer<typeof CardLengthDto>;

/** How Nest answers an exception. */
export const ProblemDto = z.object({
  statusCode: z.number(),
  message: z.string(),
  error: z.string().optional(),
});
