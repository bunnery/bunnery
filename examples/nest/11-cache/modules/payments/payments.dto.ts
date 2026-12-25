/** What the payments routes take and answer, as schemas, and their types. */
import { z } from "zod";

/** A payment, as a client sends it. */
export const PaymentDto = z.object({ amount: z.number().int().positive() });
export type Payment = z.infer<typeof PaymentDto>;

/** What a payment is answered with: `run` counts the handler's runs. */
export const ReceiptDto = z.object({ run: z.number(), amount: z.number() });
export type Receipt = z.infer<typeof ReceiptDto>;

/** A run count, for the routes that answer nothing else. */
export const RunDto = z.object({ run: z.number() });
export type Run = z.infer<typeof RunDto>;
