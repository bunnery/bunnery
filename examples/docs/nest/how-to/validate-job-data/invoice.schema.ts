import { z } from "zod";

/** An invoice to send: who to, and how much in cents. */
export const InvoiceSchema = z.object({
  customer: z.string().min(1),
  cents: z.number().int().positive(),
});

export type Invoice = z.output<typeof InvoiceSchema>;
